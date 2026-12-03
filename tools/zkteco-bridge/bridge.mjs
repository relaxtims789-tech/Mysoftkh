// MySoft Attendance - ZKTeco bridge (ZKTeco B3-C and other ZKTeco terminals with TCP/IP).
//
// Runs on a Windows PC in the office, on the same network as the fingerprint machine(s). Every minute it reads the
// attendance log from each machine (TCP port 4370) and sends the new punches to the attendance system:
//   POST <apiUrl>/api/integrations/punches   with the API key ("Send attendance" permission)
// The system ignores punches it already has (externalId), so sending again after a power or internet cut is safe.
//
//   node bridge.mjs           run forever (what start-bridge.bat does)
//   node bridge.mjs --test    check the machines and the API key, send nothing
//   node bridge.mjs --once    one round, then exit
//
// Settings: config.json next to this file (copy config.example.json). Progress: state.json. Log: bridge.log.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(DIR, 'config.json');
const STATE_FILE = path.join(DIR, 'state.json');
const LOG_FILE = path.join(DIR, 'bridge.log');
const BATCH = 500; // the API takes up to 1000 punches per request
const MAX_LOG_BYTES = 5 * 1024 * 1024;

// ---------------------------------------------------------------- logging

export function log(level, msg) {
  const d = new Date(); // this PC's local time (Cambodia), easier to compare with the machine than UTC
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 8)}`;
  const line = `${stamp} ${level.padEnd(5)} ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch {
    /* logging must never stop the bridge */
  }
}

// ---------------------------------------------------------------- settings

export function loadConfig(file = CONFIG_FILE) {
  if (!fs.existsSync(file)) {
    throw new Error(`Settings file missing: ${file}\nCopy config.example.json to config.json and fill it in.`);
  }
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const problems = [];
  if (!/^https?:\/\/.+/.test(c.apiUrl || '')) problems.push('"apiUrl" must be the system address, e.g. https://attendance.mysoftkh.com');
  if (!/^qra_/.test(c.apiKey || '')) problems.push('"apiKey" must be the API key from Admin > Settings > Integrations (starts with qra_)');
  if (!/^[+-]\d{2}:\d{2}$/.test(c.timezone || '+07:00')) problems.push('"timezone" must look like +07:00');
  if (!Array.isArray(c.devices) || !c.devices.length) problems.push('"devices" must list at least one machine');
  for (const [i, d] of (c.devices || []).entries()) {
    if (!d.ip) problems.push(`devices[${i}]: "ip" is missing`);
  }
  if (problems.length) throw new Error(`config.json:\n - ${problems.join('\n - ')}`);
  return {
    apiUrl: c.apiUrl.replace(/\/+$/, ''),
    apiKey: c.apiKey,
    timezone: c.timezone || '+07:00',
    intervalSeconds: Math.max(15, Number(c.intervalSeconds) || 60),
    // Punches older than this date are never sent (the machine may hold years of history).
    sendFrom: /^\d{4}-\d{2}-\d{2}$/.test(c.sendFrom || '') ? c.sendFrom : null,
    // true = send the machine's check-in / check-out key (state); false = the system decides (first punch = check-in).
    usePunchState: c.usePunchState === true,
    devices: c.devices.map((d, i) => ({
      name: d.name || `Machine ${i + 1}`,
      ip: d.ip,
      port: Number(d.port) || 4370,
      branchCode: d.branchCode || undefined,
      timeoutMs: Number(d.timeoutMs) || 10000,
    })),
  };
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { devices: {} };
  }
}

function saveState(state) {
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

// ---------------------------------------------------------------- punches

const pad = (n) => String(n).padStart(2, '0');

/**
 * The machine stores its own wall-clock time. The library turns it into a Date in this PC's time zone, so the local
 * date parts are the machine's clock; they are sent with the machine's time zone (config "timezone", Cambodia +07:00).
 */
export function wallClock(recordTime, timezone) {
  const d = recordTime instanceof Date ? recordTime : new Date(recordTime);
  if (isNaN(d.getTime())) return null;
  const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return { iso: `${local}${timezone}`, key: local.replace(/\D/g, ''), date: local.slice(0, 10) };
}

/** ZKTeco punch state (the F-keys / status keys) to the system's punch type. */
const STATE_TYPE = { 0: 'check_in', 1: 'check_out', 2: 'lunch_out', 3: 'lunch_in', 4: 'check_in', 5: 'check_out' };

/** Machine records -> API punches (new ones only, oldest first). */
export function toPunches(records, { device, serial, timezone, sendFrom, sentUntilKey, usePunchState }) {
  const punches = [];
  for (const r of records) {
    const userId = String(r.user_id ?? r.userId ?? '').trim();
    const t = wallClock(r.record_time ?? r.recordTime, timezone);
    if (!userId || !t) continue;
    if (sendFrom && t.date < sendFrom) continue;
    if (sentUntilKey && t.key <= sentUntilKey) continue; // already sent (and the API skips duplicates anyway)
    const p = {
      employeeCode: userId,
      time: t.iso,
      // Stable even if the machine's log is cleared: machine + person + exact time.
      externalId: `${serial}:${userId}:${t.key}`,
      source: 'zkteco',
      method: 'fingerprint',
      ...(device.branchCode ? { branchCode: device.branchCode } : {}),
    };
    if (usePunchState && STATE_TYPE[r.state] !== undefined) p.type = STATE_TYPE[r.state];
    punches.push({ punch: p, key: t.key });
  }
  punches.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return punches;
}

export async function sendPunches(config, punches, fetchImpl = fetch) {
  const res = await fetchImpl(`${config.apiUrl}/api/integrations/punches`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.apiKey, 'user-agent': 'cam-zkteco-bridge/1.0' },
    body: JSON.stringify({ punches }),
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { message: text.slice(0, 200) };
  }
  if (!res.ok) {
    const hint = res.status === 401 ? ' (wrong or revoked API key)' : res.status === 403 ? ' (the key needs the "Send attendance" permission)' : '';
    throw new Error(`System answered ${res.status}${hint}: ${body.message ?? text.slice(0, 200)}`);
  }
  return body;
}

// ---------------------------------------------------------------- machine

/** Readable text for errors from zkteco-js (its ZkError wraps the real error, sometimes several times). */
export function describeError(e) {
  let x = e;
  for (let i = 0; i < 5 && x && typeof x === 'object' && x.err && !(x instanceof Error && x.message && !x.err); i++) x = x.err;
  const code = x?.code || e?.err?.code;
  const hints = {
    ETIMEDOUT: 'no answer (timed out): wrong IP address, machine off, or not on the same network',
    ECONNREFUSED: 'the machine refused the connection: wrong port (normally 4370) or the machine is busy',
    EHOSTUNREACH: 'the machine cannot be reached from this PC: check the IP address and network',
    ENETUNREACH: 'this PC has no route to that network: check the IP address',
    ECONNRESET: 'the connection was cut: another program (e.g. ZKTime) may be using the machine, or Comm Key is not 0',
  };
  if (code && hints[code]) return `${hints[code]} [${code}]`;
  const msg = x?.message || (typeof e?.toast === 'function' ? e.toast() : '') || e?.message;
  return msg || (typeof e === 'string' ? e : JSON.stringify(e?.getError?.() ?? e)?.slice(0, 300) || 'unknown error');
}

const require = createRequire(import.meta.url);

async function readDevice(device) {
  let Zkteco;
  try {
    Zkteco = require('zkteco-js');
  } catch {
    throw new Error('The zkteco-js package is not installed. Run start-bridge.bat (it installs it), or "npm install" in this folder.');
  }
  const zk = new Zkteco(device.ip, device.port, device.timeoutMs, 5200);
  try {
    await zk.createSocket();
    const serial = String((await zk.getSerialNumber().catch(() => '')) || '').replace(/[^\w-]/g, '') || device.ip.replace(/\./g, '-');
    const info = await zk.getInfo().catch(() => null);
    const att = await zk.getAttendances();
    return { serial, info, records: att?.data ?? [] };
  } finally {
    await zk.disconnect().catch(() => undefined);
  }
}

// ---------------------------------------------------------------- one round

const unknownWarned = new Set();

async function syncDevice(config, device, state) {
  const { serial, records } = await readDevice(device);
  const ds = (state.devices[serial] ??= { name: device.name, sentUntil: null, firstRun: new Date().toISOString() });
  ds.name = device.name;
  // First run without "sendFrom": start with today's punches only (not the machine's whole history).
  const sendFrom = config.sendFrom ?? ds.startDate ?? (ds.startDate = wallClock(new Date(), config.timezone).date);
  const items = toPunches(records, { device, serial, timezone: config.timezone, sendFrom, sentUntilKey: ds.sentUntil, usePunchState: config.usePunchState });
  if (!items.length) {
    ds.lastCheck = new Date().toISOString();
    return { serial, total: records.length, sent: 0, created: 0 };
  }
  let created = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const chunk = items.slice(i, i + BATCH);
    const r = await sendPunches(config, chunk.map((x) => x.punch));
    created += r.created ?? 0;
    for (const [j, res] of (r.results ?? []).entries()) {
      const p = chunk[j]?.punch;
      if (res.result === 'unknown_employee' && p && !unknownWarned.has(`${serial}:${p.employeeCode}`)) {
        unknownWarned.add(`${serial}:${p.employeeCode}`);
        log('WARN', `${device.name}: user ID ${p.employeeCode} is not an Employee ID in the system; their punches are skipped. Use the same ID on the machine and in Admin > Employees.`);
      } else if (res.result === 'invalid' && p) {
        log('WARN', `${device.name}: punch of ${p.employeeCode} at ${p.time} was refused as invalid (check the machine's date and time).`);
      }
    }
    // Progress is saved after each successful batch, so a cut never loses or repeats much.
    ds.sentUntil = chunk[chunk.length - 1].key;
    ds.lastSent = new Date().toISOString();
    saveState(state);
  }
  ds.lastCheck = new Date().toISOString();
  return { serial, total: records.length, sent: items.length, created };
}

export async function runOnce(config, state = loadState()) {
  let ok = true;
  for (const device of config.devices) {
    try {
      const r = await syncDevice(config, device, state);
      if (r.sent) log('INFO', `${device.name} (${device.ip}, SN ${r.serial}): sent ${r.sent} punch(es), ${r.created} new.`);
      else log('INFO', `${device.name} (${device.ip}): no new punches (${r.total} on the machine).`);
    } catch (e) {
      ok = false;
      log('ERROR', `${device.name} (${device.ip}:${device.port}): ${describeError(e)}`);
    }
  }
  saveState(state);
  return ok;
}

// ---------------------------------------------------------------- test mode

async function selfTest(config) {
  let ok = true;
  log('INFO', `Testing ${config.devices.length} machine(s) and ${config.apiUrl} ...`);
  for (const device of config.devices) {
    try {
      const { serial, info, records } = await readDevice(device);
      const last = records
        .map((r) => ({ id: String(r.user_id ?? ''), t: wallClock(r.record_time, config.timezone) }))
        .filter((x) => x.t)
        .sort((a, b) => (a.t.key < b.t.key ? -1 : 1))
        .slice(-5);
      log('OK', `${device.name} (${device.ip}:${device.port}) answers. Serial ${serial}; ${info?.userCounts ?? '?'} users; ${records.length} punches stored.`);
      for (const x of last) log('OK', `   last punches: user ${x.id} at ${x.t.iso}`);
      if (last.length) {
        const newest = new Date(last[last.length - 1].t.iso);
        if (newest.getTime() > Date.now() + 10 * 60000) log('WARN', '   The newest punch is in the future: check the machine date and time (Menu > System > Date/Time).');
      }
    } catch (e) {
      ok = false;
      log('ERROR', `${device.name} (${device.ip}:${device.port}) does not answer: ${describeError(e)}`);
      log('ERROR', '   Check: cable and power, "ping ' + device.ip + '", same network as this PC, port 4370, and Comm Key = 0 on the machine (Menu > COMM).');
    }
  }
  // Checks the key with a punch for an ID that cannot exist: the system answers "unknown_employee" and saves nothing.
  try {
    const r = await sendPunches(config, [{ employeeCode: '__bridge_test__', time: wallClock(new Date(), config.timezone).iso, externalId: `bridge-test:${Date.now()}`, source: 'zkteco' }]);
    if (r.results?.[0]?.result === 'unknown_employee') log('OK', `${config.apiUrl} accepts the API key (test sent nothing to attendance).`);
    else log('WARN', `Unexpected answer from the system: ${JSON.stringify(r).slice(0, 200)}`);
  } catch (e) {
    ok = false;
    log('ERROR', `The system refused the API key or cannot be reached: ${e?.message || e}`);
  }
  log(ok ? 'OK' : 'ERROR', ok ? 'All checks passed. Start the bridge with start-bridge.bat.' : 'Some checks failed (see above).');
  return ok;
}

// ---------------------------------------------------------------- main

async function main() {
  const args = process.argv.slice(2);
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    log('ERROR', e.message);
    process.exitCode = 1;
    return;
  }
  if (args.includes('--test')) {
    process.exitCode = (await selfTest(config)) ? 0 : 1;
    return;
  }
  if (args.includes('--once')) {
    process.exitCode = (await runOnce(config)) ? 0 : 1;
    return;
  }
  log('INFO', `ZKTeco bridge started: ${config.devices.map((d) => `${d.name} ${d.ip}`).join(', ')} -> ${config.apiUrl}, every ${config.intervalSeconds} s.`);
  let running = false;
  const tick = async () => {
    if (running) return; // a slow machine must not start a second round on top of the first
    running = true;
    try {
      await runOnce(config);
    } finally {
      running = false;
    }
  };
  await tick();
  setInterval(tick, config.intervalSeconds * 1000);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    log('ERROR', e?.stack || String(e));
    process.exitCode = 1;
  });
}
