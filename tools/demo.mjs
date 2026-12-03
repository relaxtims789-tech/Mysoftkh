// 6-month demo on this PC only, kept apart from your own local data:
//   node tools/demo.mjs            start the demo on http://localhost:3390 (first start loads 6 months of sample data)
//   node tools/demo.mjs --reset    wipe the demo and load it again
// It has its own PostgreSQL (port 54350, folder data/demo/pg) and files (data/demo/storage); your normal local app
// (port 3300, data/pg) and the live site are never touched.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = path.join(ROOT, 'apps', 'api');
const DEMO = path.join(ROOT, 'data', 'demo');
const PORT = process.env.DEMO_PORT || '3390';
// Set before pg.mjs is loaded: it reads them once.
process.env.PG_PORT = process.env.DEMO_PG_PORT || '54350';
process.env.PG_DIR = path.join(DEMO, 'pg');
const { startPostgres, DATABASE_URL } = await import('./pg.mjs');

const env = {
  ...process.env,
  DATABASE_URL,
  PORT,
  PUBLIC_URL: `http://localhost:${PORT}`,
  STORAGE_DIR: path.join(DEMO, 'storage'),
  // Local demo only: photos stay on this PC (never cloud storage).
  KSTORAGE_URL: '', KSTORAGE_API_KEY: '', BLOB_READ_WRITE_TOKEN: '',
};
if (!/^postgres:\/\/[^@]+@(127\.0\.0\.1|localhost)[:/]/.test(env.DATABASE_URL)) throw new Error('The demo only runs on a database on this PC.');

const children = [];
const run = (cmd, args, opts = {}) => {
  const child = cmd === 'node'
    ? spawn(process.execPath, args, { stdio: 'inherit', env, ...opts })
    : spawn([cmd, ...args].join(' '), { stdio: 'inherit', shell: true, env, ...opts });
  children.push(child);
  return child;
};
const wait = (child) => new Promise((resolve, reject) => child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`)))));
const portOpen = (port) => new Promise((resolve) => { const s = net.connect({ port, host: '127.0.0.1' }, () => { s.end(); resolve(true); }); s.on('error', () => resolve(false)); });

// Never stop other PostgreSQL servers: if the demo port is taken by something that does not answer, stop here.
if (await portOpen(Number(process.env.PG_PORT))) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: DATABASE_URL.replace(/\/[^/]+$/, '/postgres'), connectionTimeoutMillis: 4000 });
  const ok = await client.connect().then(() => true, () => false);
  client.end().catch(() => {});
  if (!ok) throw new Error(`Port ${process.env.PG_PORT} is in use by something else. Close it, or set DEMO_PG_PORT to another port.`);
}
if (await portOpen(Number(PORT))) throw new Error(`Port ${PORT} is already in use (is the demo already running?). Set DEMO_PORT to use another port.`);

// Wipe only after the checks above: never while a demo database may still be using the folder.
if (process.argv.includes('--reset')) {
  fs.rmSync(DEMO, { recursive: true, force: true });
  console.log('Demo data wiped.');
}
fs.mkdirSync(DEMO, { recursive: true });


const db = await startPostgres();
let shuttingDown = false;
async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const c of children) if (!c.killed) c.kill();
  await db.stop().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  if (!fs.existsSync(path.join(API, 'dist', 'main.js')) || !fs.existsSync(path.join(ROOT, 'apps', 'web', 'dist', 'index.html'))) {
    await wait(run('npm', ['run', 'build'], { cwd: ROOT }));
  }
  const seeded = path.join(DEMO, 'seeded');
  if (!fs.existsSync(seeded)) {
    console.log('Loading 6 months of demo data (about a minute)...');
    await wait(run('node', ['dist/database/seed.js', '--reset', '--rich', '--days', '183', '--employees', '120'], { cwd: API }));
    fs.writeFileSync(seeded, new Date().toISOString());
  }
  const api = run('node', ['dist/main.js'], { cwd: API });
  api.on('exit', (code) => shutdown(code ?? 0));
  await payrollOnce();
  console.log(`\nDemo ready: http://localhost:${PORT}/admin  (sign-ins: ${path.join(DEMO, 'storage', 'demo-logins.txt')})\nPress Ctrl+C to stop.`);
} catch (e) {
  console.error(e.message);
  await shutdown(1);
}

/** First start only: payroll for the last 6 months (paid, except the last month which is approved). */
async function payrollOnce() {
  const flag = path.join(DEMO, 'payroll-done');
  if (fs.existsSync(flag)) return;
  const base = `http://127.0.0.1:${PORT}/api`;
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const login = await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'admin@camdemo.com', password: 'Demo@1234' }) })).json();
  const h = { 'content-type': 'application/json', authorization: `Bearer ${login.accessToken}` };
  const now = new Date();
  const months = [];
  for (let k = 6; k >= 1; k--) {
    // This PC's own date (Cambodia time), not UTC: on 1 December the last 6 months are June-November.
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  for (const [i, m] of months.entries()) {
    const step = async (what) => {
      const r = await fetch(`${base}/payroll/runs/${m}/${what}`, { method: 'POST', headers: h, body: JSON.stringify(what === 'calculate' ? { exchangeRate: 4100 } : {}) });
      if (!r.ok) throw new Error(`Payroll ${m} ${what}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    };
    await step('calculate');
    await step('approve');
    if (i < months.length - 1) await step('paid');
    console.log(`Payroll ${m}: ${i < months.length - 1 ? 'paid' : 'approved'}`);
  }
  fs.writeFileSync(flag, new Date().toISOString());
}
