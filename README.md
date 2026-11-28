# DARTime Immersive · OJT Attendance Management System

**Department of Agrarian Reform – Batangas.** *Track Time. Ensure Accountability.*

A shared time in / time out kiosk for OJT students. The webcam recognizes each registered student's face and records **Time in, Lunch out, Lunch in, Time out**. It also generates each student's **Civil Service Form No. 48 (Daily Time Record)** in the DAR style, two copies per A4 page.

Students, faces, punches and punch photos are saved on the **server**, so they are still there after a redeploy and on any device.

## Visitors and admin

- **Visitors** see only the Punch screen: five option boxes (Auto, Time in, Lunch out, Lunch in, Time out), the camera, and after a punch only their own name and what was recorded. They cannot see the student list, hours or other records.
- **Admin** uses the *Admin login* button. The admin registers students (details and 3–5 face photos), sees today's board, the month log, the DTR form and the settings.
- The punch time comes from the **server clock** (Philippine time by default), not from the visitor's device.

## Deploy on Railway (data survives redeploys)

1. Push this folder to a GitHub repo and create a Railway project from it. Railway builds it with `npm start`.
2. In the same project press **+ New → Database → PostgreSQL**.
3. Open your app service → **Variables** and add:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (use *Add reference*, pick your Postgres service)
   - `ADMIN_USER` = the admin username, `ADMIN_PASSWORD` = a long password (this replaces the default login, and the repo never contains it)
   - optional `TZ_NAME` = `Asia/Manila`
4. **Settings → Networking → Generate domain**, then open the address (it is https, so the camera works).

No Postgres? Add a **Volume** mounted at `/data` and set `DATA_DIR=/data` instead. Without either, data is lost on redeploy.

If `ADMIN_PASSWORD` is not set, the built-in default login `BEBEBOYS` / `BEBEBOYKO` works. Change it right away (set the variables above, or Settings → Admin account).

## Run on your computer

```
npm install
npm start
```
Open http://localhost:3000. Data goes to the `data/` folder (or Postgres if `DATABASE_URL` is set).

## Registering students

Admin → **Students**: type the details, tick the consent box and upload 3–5 clear, front-facing photos (one person per photo, good light), or use the camera. Photos from phones are shrunk automatically. A face already registered under another name is rejected.

## Notes

- Motion uses [GSAP](https://gsap.com) from the cdnjs CDN (page intro, tab changes, punch confirmation, camera scan line, counters). If the CDN is blocked the app works the same without animation. It is also skipped when the device is set to reduce motion.
- Face models load from the internet (jsDelivr) when the page opens. For offline use run `sh download-models.sh` (or `download-models.ps1` on Windows) and redeploy.
- The camera needs `https://` or `localhost`.
- Faces are biometric data. Get each student's consent (Data Privacy Act, RA 10173) and delete them when the OJT ends.
- Face recognition can be fooled by a photo of a person. Turn on *Require a blink* in Settings to make that harder.
- Backups: Settings → Backup downloads everything except punch photos.

## Kiosk lock and install as an app

- **Install:** open the site on the office tablet in Chrome and use Install app / Add to Home Screen. It opens full screen like a normal app.
- **Lock to the office tablet:** log in as admin, open Settings, Kiosk devices, tap Register this device on the tablet, then turn on "Only registered devices can punch". Any other phone or computer sees a locked camera and the server refuses its punches.

## The immersive look

The punch screen is three scenes you scroll through: dawn (welcome, 3D clock, Philippine time), day (choose Time in, Lunch out, Lunch in, Time out or Auto) and night (the camera). On phones and short screens the scenes become a normal scroll. Everything else (tabs, DTR, students, settings) is the same as DARTime.
