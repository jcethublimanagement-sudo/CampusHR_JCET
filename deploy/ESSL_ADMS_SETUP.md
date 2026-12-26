# eSSL Biometric Terminal (ADMS / ICLOCK) Direct Cloud Push Setup

CampusHR supports direct real-time attendance pushes from **eSSL / ZKTeco** biometric terminals (e.g. `L/BM/01`) over the standard **ADMS / ICLOCK** protocol.

---

## 1. Enable on Vercel (Server Side)

1. Get the device **Serial Number** from the machine keypad:
   - Press **`M/OK`** → **System Info** → **Device Info** → **Serial Num** (e.g. `BWXP231460123`).
2. In the Vercel project → **Settings → Environment Variables** (Production), add:
   ```env
   ESSL_ALLOWED_SNS=BWXP231460123
   ```
   *(For multiple campus devices, separate serial numbers with commas: `SN1,SN2,SN3`.)*
3. Redeploy. Only serial numbers listed in `ESSL_ALLOWED_SNS` are accepted; all other callers receive `403`.

---

## 2. Configure the eSSL Machine (`L/BM/01` Keypad)

1. Press **`M/OK`** → **Comm.** → **Cloud Server Setting** (or **ADMS**).
2. Set:
   - **Server Mode:** `ADMS`
   - **Enable Domain Name:** `ON`
   - **Server Address:** your Vercel production domain, e.g. `campushr.vercel.app`
   - **Server Port:** `443`
   - **HTTPS:** `ON` *(required for Vercel)*
   - **Enable Proxy Server:** `OFF`
3. Save and reboot the device.

> **No `HTTPS` toggle on the machine?** (JCET's `X2008` has none.) Vercel redirects plain HTTP and these terminals do not follow it, so use the relay below.

### Relay for machines without HTTPS

[`scripts/essl-relay.mjs`](../scripts/essl-relay.mjs) runs on a college computer on the same network as the machine. The machine sends plain HTTP to it, and it forwards the `/iclock/` requests to CampusHR over HTTPS.

1. On that computer, install Node.js (LTS) and copy `essl-relay.mjs` onto it.
2. Run it, and leave the window open:
   ```bash
   node essl-relay.mjs https://campushr-jcet-rust.vercel.app
   ```
   It prints the address to use. Allow it through the firewall on the local network only; never forward this port from the internet.
3. On the machine: **Server Mode** `ADMS`, **Enable Domain Name** `OFF`, **Server Address** the computer's IP, **Server Port** `8081`.
4. Give the computer a fixed IP (a DHCP reservation on the router), so the address does not change.
5. Set the relay to start when the computer starts (Task Scheduler on Windows, `systemd` on Linux, `launchd` on macOS).

Each request is printed as a line ending in its status: `200` is accepted, `403` or `503` means `ESSL_ALLOWED_SNS` is wrong or missing, `502` means the computer cannot reach CampusHR.

> **Add staff with their machine IDs before you connect the machine.** The server asks for everything the machine has stored (`ATTLOGStamp=0`), so old punches may upload too. They are saved whatever their date, and punches from IDs that match no active employee are dropped. Check that no ID was reused from someone who has left, or their old punches go to the new person.

---

## 3. Map Employee IDs (`biometric_pin`)

CampusHR automatically matches incoming eSSL `PIN` values against:
1. `employees.biometric_pin` (exact match — e.g., numeric machine ID `101`, `102`), **OR**
2. `employees.employee_code` (case-insensitive — e.g., `JCET-CSE-001`).

If staff are enrolled in `L/BM/01` with numeric IDs (`101`, `102`, ...), set each employee's `biometric_pin` once so punches link automatically.

The first scan of a day is the check-in and the last scan is the check-out, in whatever order they arrive. A second scan within 5 minutes of check-in is ignored. Punches never change a day that is on duty, on leave, or entered or corrected by HR.

---

## 4. Check That a Machine Is Connected

In CampusHR open **Attendance → Biometric Sync → Machines**. Every serial number in `ESSL_ALLOWED_SNS` is listed with **Last heard from**, or **Never connected**. The time is saved at most once every 5 minutes, and the machine asks for work every 60 seconds.

---

## 5. Endpoints Exposed by CampusHR

| Endpoint | Purpose |
|---|---|
| `GET /iclock/cdata?SN=<SN>&options=all` | Device handshake; returns IST (`TimeZone=330`) & `Realtime=1` |
| `POST /iclock/cdata?SN=<SN>&table=ATTLOG` | Ingests tab-separated punches → feeds `syncBiometricPunches()` → replies `OK: <count>` |
| `GET /iclock/getrequest?SN=<SN>` | Heartbeat (`OK`) |
| `POST /iclock/devicecmd?SN=<SN>` | Command acknowledgement (`OK`) |
