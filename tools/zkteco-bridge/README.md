# ZKTeco bridge — link the ZKTeco B3-C fingerprint machine to MySoft Attendance

The bridge is a small program on a Windows PC in the office. Every minute it reads the attendance log from the
fingerprint machine over the office network and sends the new punches to MySoft Attendance. Fingerprint check-ins then
appear in **Live attendance**, **Reports** and **Payroll** together with QR scans, with the same late / overtime rules.

```
 ZKTeco B3-C ──(office network, port 4370)──> office PC: ZKTeco bridge ──(internet, https + API key)──> MySoft Attendance
```

Works with the B3-C and other ZKTeco machines with a network port (TCP/IP). Several machines can be listed.

## What you need

| Item | Notes |
|---|---|
| ZKTeco B3-C | Connected to the office router with a network cable |
| A Windows PC that stays on | On the same network as the machine, with internet. If it is off, punches wait in the machine and are sent when it is back on |
| Node.js 20 or newer on that PC | Download the **LTS** version from https://nodejs.org and install it with the default options |
| An API key | From the admin dashboard (step 3) |
| This folder | `tools\zkteco-bridge` (copy it to the PC, e.g. to `C:\cam-zkteco-bridge`) |

## Step 1 — Set up the machine

1. **Network** — on the B3-C: **Menu → COMM → Ethernet** (or *Network*):
   - IP address: a fixed address outside your router's automatic range, e.g. `192.168.1.201`
   - Subnet mask `255.255.255.0`, Gateway = your router (e.g. `192.168.1.1`), DHCP **off**
2. **Comm Key** — **Menu → COMM → PC Connection** (or *Comm Key*): set it to **0**. The bridge cannot use a Comm Key.
3. **Date and time** — **Menu → System → Date/Time**: Cambodia time. A wrong clock gives wrong late / on-time results.
4. **Close other software** that talks to the machine all the time (e.g. ZKTime / ZKBio Time on another PC). Two programs
   reading the same machine at once cut each other off.

From the office PC, check the machine answers (type it in **Command Prompt**):

```bash
ping 192.168.1.201
```

## Step 2 — Use the same ID on the machine and in the system

When you enroll a person's fingerprint, the **User ID on the machine must be their Employee ID** in
**Admin → Employees**.

- The machine keeps IDs as numbers and drops leading zeros. That is handled: machine ID **16** matches Employee ID
  **016**, as long as only one employee could match.
- Punches of a User ID that is not an employee are **not saved**; the bridge log warns once per unknown ID.
- Employees enrolled earlier with other numbers: change the Employee ID in the system, or re-enroll them on the machine.

## Step 3 — Create the API key

In the admin dashboard: **Admin → Settings → Integrations**

1. Name: `ZKTeco B3-C – Phnom Penh` · tick **Send attendance** only · **Create API key**.
2. Copy the key (starts with `qra_`). It is shown only once; if lost, revoke it and make a new one.

While there, note the **branch code** in **Admin → Branches** (e.g. `PP`) of the branch where the machine hangs.

## Step 4 — Settings on the PC

In the bridge folder, copy `config.example.json` to **`config.json`** and open it with Notepad:

```json
{
  "apiUrl": "https://attendance.mysoftkh.com",
  "apiKey": "qra_PASTE_THE_API_KEY_HERE",
  "timezone": "+07:00",
  "intervalSeconds": 60,
  "sendFrom": "",
  "usePunchState": false,
  "devices": [
    { "name": "B3-C Phnom Penh", "ip": "192.168.1.201", "port": 4370, "branchCode": "PP" }
  ]
}
```

| Setting | Meaning |
|---|---|
| `apiUrl` | The system address (change it if you move to your own domain) |
| `apiKey` | The key from step 3 |
| `timezone` | Time zone of the machine's clock. Cambodia: `+07:00` |
| `intervalSeconds` | How often to read the machine (60 = every minute) |
| `sendFrom` | Oldest date to send, e.g. `"2026-11-01"`. Empty = start from the day the bridge first runs (the machine's old history is not sent) |
| `usePunchState` | `false` (recommended): the system decides — first punch of the day = check-in, later = check-out. `true`: use the machine's check-in / check-out keys |
| `devices` | One line per machine: a name, its IP, port `4370`, and the branch code. Add more machines with more lines |

`config.json` holds the API key: keep it on that PC only.

## Step 5 — Test

Double-click **`test-connection.bat`**. The first time it installs what it needs (internet required). It checks the
machine and the API key **without sending any attendance**:

```
OK    B3-C Phnom Penh (192.168.1.201:4370) answers. Serial BOCK…; 12 users; 345 punches stored.
OK       last punches: user 16 at 2026-11-19T07:58:12+07:00
OK    https://attendance.mysoftkh.com accepts the API key (test sent nothing to attendance).
OK    All checks passed. Start the bridge with start-bridge.bat.
```

## Step 6 — Start it, and start it with Windows

0. **Add the employees in the system first** (Employee ID = machine User ID). Punches of IDs that are not employees yet
   are skipped and not sent again later. If you add employees after starting, stop the bridge, delete `state.json`, set
   `"sendFrom"` to the first day you want (e.g. `"2026-11-01"`) and start it again: it re-sends from that day and the
   system keeps only what it does not have yet.
1. Double-click **`start-bridge.bat`**. Leave the window open (minimise it). It sends today's punches, then checks every
   minute. If it ever stops, it restarts by itself after 30 seconds.
2. Double-click **`install-autostart.bat`** once, so the bridge starts by itself when you sign in to Windows.
   (To undo: open Command Prompt in the folder and run `install-autostart.bat remove`.)
3. In Windows, set the PC to **never sleep** (Settings → System → Power) and to sign in automatically after a restart,
   or the bridge only runs after someone signs in.

Check the result: punch a finger on the machine, wait a minute, then open **Admin → Live attendance**.

## Daily use and problems

- **Log:** `bridge.log` in the folder (what was sent, warnings, errors). **Progress:** `state.json` (what was already
  sent; delete it to send again from `sendFrom` — the system ignores punches it already has).
- Sending the same punches again is always safe: the system skips duplicates.

| Message / problem | Fix |
|---|---|
| `does not answer: no answer (timed out)` | Wrong IP, machine off, cable, or the PC is on another network. `ping` the machine. |
| `the machine refused the connection` | Port is not 4370, or the machine is busy. Restart the machine. |
| `the connection was cut` | Another program (ZKTime…) is using the machine, or Comm Key is not 0. |
| `System answered 401 (wrong or revoked API key)` | Copy the key again, or make a new key. |
| `System answered 403` | The key needs the **Send attendance** permission. |
| `user ID 25 is not an Employee ID in the system` | Give that person the same ID in Admin → Employees, or re-enroll them on the machine. |
| `punch ... was refused as invalid` | The machine's date/time is wrong (in the future). Fix it in Menu → System → Date/Time. |
| Times are 7 hours off | Wrong `timezone` in config.json, or wrong time on the machine. |

## Updating the bridge

Copy the new `bridge.mjs` (and other files) over the old ones, keeping `config.json` and `state.json`, then restart
`start-bridge.bat`.
