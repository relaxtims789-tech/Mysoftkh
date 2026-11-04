# Move QR Attendance to Google Cloud

This guide moves the live system from the current VPS (188.166.230.17, shared with SMW) to a **Google Cloud
Compute Engine VM**. The app, `setup.sh`, Docker Compose, Caddy and the nightly backups work unchanged on it; only the
server changes. Keep the **same domains**, so printed QR posters, phones and Telegram bots keep working.

Read [DEPLOY.md](DEPLOY.md) first; this guide only covers what is different on Google Cloud and how to move the data.

## Why a VM (Compute Engine), not Cloud Run

| | Compute Engine VM (recommended) | Cloud Run + Cloud SQL |
|---|---|---|
| Code changes | None | Logos/photos must move from `/data` to Cloud Storage; the nightly jobs (03:00 demo rebuild, check-out reminders, summaries) need an always-on instance or Cloud Scheduler |
| Setup | `setup.sh`, the same as today | Cloud SQL, Artifact Registry, Secret Manager, a load balancer or domain mapping |
| Cost (Singapore) | about US$20–35/month | about US$30–60/month (Cloud SQL alone is about $10–25) |

Start with the VM. Moving to Cloud Run later only makes sense if you need autoscaling.

## Map of what changes

| Today | On Google Cloud |
|---|---|
| VPS in Singapore | Compute Engine VM, region **asia-southeast1 (Singapore)** |
| VPS IP address | **Reserved static external IP** (otherwise the IP changes when the VM restarts) |
| `ufw` firewall | **VPC firewall rules** (tick *Allow HTTP/HTTPS traffic*) |
| root password + WinSCP | Google sign-in, **SSH in browser** (with an *Upload file* button), `sudo` |
| VPS snapshots | **Snapshot schedule** on the VM disk |
| Copying backups by hand | Nightly copy of `backups/` to a **Cloud Storage bucket** |
| DNS at GoDaddy | Unchanged (only the A records' IP changes). Cloud DNS is optional. |

## 1. Create the project and the VM

1. Open <https://console.cloud.google.com>, create a project (e.g. `mysoft-attendance`) and **enable billing**.
   Set a **budget alert** (Billing → Budgets & alerts, e.g. US$40) so a mistake can't cost much.
2. **VPC network → IP addresses → Reserve external static IP**: name `qr-attendance-ip`, region
   `asia-southeast1`, *Standard* or *Premium* tier. Note the IP.
3. **Compute Engine → VM instances → Create instance**:

   | Field | Value |
   |---|---|
   | Name | `qr-attendance` |
   | Region / zone | `asia-southeast1` (Singapore), any zone |
   | Machine type | **e2-small** (2 GB) for the main app only; **e2-medium** (4 GB) if you also run the public demo |
   | Boot disk | **Ubuntu 24.04 LTS**, *Balanced persistent disk*, **30–40 GB** |
   | Firewall | tick **Allow HTTP traffic** and **Allow HTTPS traffic** |
   | Networking → external IPv4 | choose the reserved `qr-attendance-ip` |
   | Security → Access scopes | **Set access for each API → Storage: Read Write** (needed for backups to Cloud Storage) |

4. Also allow HTTP/3 (optional): **VPC network → Firewall → Create rule**, target tag `https-server`, UDP 443.

## 2. Install the app on the VM (fresh, no data yet)

1. In **VM instances**, click **SSH** next to the VM. A terminal opens in the browser.
2. Click **Upload file** (top right of the SSH window) and upload `qr-attendance-deploy.zip` (made with
   `npm run package` on your PC). It lands in your home folder.
3. Bring over the **old `.env`** from the current server (download it with WinSCP, then upload it the same way).
   **It must be the same file**: `DB_PASSWORD` and `JWT_SECRET` must not change, or users are signed out and the restored
   database will not accept the new password.
4. Run:

   ```bash
   sudo -i
   ```
   ```bash
   apt update && apt install -y unzip && mkdir -p /opt/qr-attendance && cd /opt/qr-attendance
   ```
   ```bash
   unzip -o /home/*/qr-attendance-deploy.zip && cp /home/*/.env /opt/qr-attendance/.env
   ```
   (If the browser upload saved the file as `env` without the dot, use `cp /home/*/env .env`.)
   ```bash
   bash setup.sh
   ```

   The script will say **DNS does not point to this server yet**. That is expected; HTTPS starts working after step 4.
   Because there is no other web server on this VM, it uses **option A** (its own Caddy), not the SMW steps.

## 3. Move the data (short downtime, about 10–20 minutes)

Do this at a quiet time (e.g. late evening Cambodia time). Tell customers beforehand.

**On the old server:**

```bash
cd /opt/qr-attendance && docker compose stop app
```
```bash
docker compose exec -T db pg_dump -U qr_attendance -Fc qr_attendance > backups/move.dump
```
```bash
tar czf /root/qr-data.tgz data backups/move.dump
```

Download `/root/qr-data.tgz` with WinSCP, then upload it to the VM with the SSH window's **Upload file** button.

**On the new VM** (as root, in `/opt/qr-attendance`):

```bash
cd /opt/qr-attendance && docker compose stop app && tar xzf /home/*/qr-data.tgz && chown -R 1000:1000 data
```
```bash
docker compose exec -T db pg_restore -U qr_attendance -d qr_attendance --clean --if-exists --no-owner --no-privileges < backups/move.dump
```
```bash
docker compose start app
```

The demo database (`qr_demo`) doesn't need moving; it is rebuilt by itself.

## 4. Switch DNS

**One day before**, lower the TTL of the records to 300 seconds (5 min) at GoDaddy, so the switch is fast.

Then change **only the attendance records** to the new static IP. SMW's records stay on the old server.

| Record | New value |
|---|---|
| `attendance` | new static IP |
| `@` (mysoftkh.com) and `www` | new static IP (only if the website is served by this app) |
| `demo.attendance`, `demo`, `www.demo` | new static IP (if the demo is used) |

When `ping attendance.mysoftkh.com` shows the new IP, run `bash setup.sh` once more on the VM. Caddy gets the
certificates within a few minutes.

## 5. Check everything

- `https://attendance.<domain>/api/health` shows `{"ok":true,…}` with a padlock.
- Sign in to `/admin`; companies, employees and today's attendance are all there.
- One employee scans a QR poster and checks in successfully (the registered phones keep working, because the domain did
  not change).
- **Telegram**: Super admin → Plans & settings → press **Set up the Mini App** on the staff bot and the admin bot. All
  steps should show ✓.
- **ABA PayWay**: the pushback URL does not change (same domain). If ABA registered your **server IP** for your merchant
  account, send them the new static IP and make a small sandbox/test payment.
- A logo and an employee photo display (proves `data` moved).

## 6. Backups on Google Cloud

1. **Disk snapshots**: Compute Engine → **Snapshots → Create snapshot schedule** (daily, keep 7–14 days, region
   asia-southeast1), then attach it to the VM's disk (Disks → the disk → Edit → Snapshot schedule).
2. **Copy the nightly dumps off the VM**: create a bucket in **Cloud Storage → Buckets** (region asia-southeast1, e.g.
   `mysoft-attendance-backups`, with a lifecycle rule *Delete after 60 days*). Then on the VM, as root:

   ```bash
   crontab -e
   ```
   and add this line (02:00 Cambodia time, one hour after the nightly backup):
   ```
   0 19 * * * gcloud storage rsync /opt/qr-attendance/backups gs://mysoft-attendance-backups/db && gcloud storage rsync -r /opt/qr-attendance/data gs://mysoft-attendance-backups/data
   ```

   Test it once by running the command by hand. If it says *insufficient scopes*, stop the VM, set
   **Storage: Read Write** under Access scopes (step 1.3), and start it again.

3. Keep a copy of `.env` somewhere safe (not only on the VM), as before.

## 7. After one week

- If everything works, remove the attendance block from `/opt/smw/Caddyfile` on the old server, then run
  `cd /opt/smw && docker compose up -d caddy`, and stop the old attendance containers
  (`cd /opt/qr-attendance && docker compose down`). Keep the old folder for a while as an extra backup.
- Raise the DNS TTL back to 1 hour.

## Updating to a new version on Google Cloud

The same as before, but the upload goes through the SSH window instead of WinSCP:

```bash
sudo -i
```
```bash
cd /opt/qr-attendance && unzip -o /home/*/qr-attendance-deploy.zip && bash setup.sh
```

## Troubleshooting on Google Cloud

| Problem | Cause and fix |
|---|---|
| HTTPS never works, `connection refused` | The VM is missing the HTTP/HTTPS firewall tick. VM → Edit → Firewall → tick both, save. |
| Site worked, then stopped after a VM restart | The IP was *ephemeral*. Reserve it as static (VPC network → IP addresses → *Promote to static*) and check DNS. |
| Build fails with "out of memory" on e2-small | `setup.sh` adds swap by itself; if it still fails, change the machine type to e2-medium (stop VM → Edit). |
| `gcloud storage rsync` says permission denied | Access scope is not *Storage: Read Write* (see section 6). |
| Higher bill than expected | Check Billing → Reports. Network egress to the internet is billed per GB; this app uses very little. |
