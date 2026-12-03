# DARTime · OJT Attendance Management System

**Department of Agrarian Reform – Batangas.** *Track Time. Ensure Accountability.*

A shared time in / time out kiosk for OJT students. The webcam recognizes each registered student's face and records **Time in, Lunch out, Lunch in, Time out**. It also generates each student's **Civil Service Form No. 48 (Daily Time Record)** in the DAR style, two copies per A4 page.

Students, faces, punches and punch photos are saved on the **server**, so they are still there after a redeploy and on any device.

## Visitors and admin

- **Visitors** see only the Punch screen: four punch-type boxes (Time in, Lunch out, Lunch in, Time out), the camera, and after a punch only their own name and what was recorded. They cannot see the student list, hours or other records.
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

- Design: colors come from the DARTime logo and the DAR Batangas seal (forest and seal green with logo gold). DARTime uses one dark theme on every device.
- Motion is built in (CSS and the Web Animations API), with no animation library. Phones and tablets with little memory or few cores start in Lite (no moving background, no 3D clock, no glow animations, smaller camera, slower face scan), and any device that stutters switches to Lite by itself and remembers it. You can also pick Full or Lite in Settings → This device. Motion is turned down when the device is set to reduce motion.
- The page is split into `index.html`, `app.css` and `app.js`. The server gzips them and the app caches them, so the kiosk opens fast. The Excel library only loads when the DTR tab is opened.
- Hands-free kiosk: the camera starts by itself (always on the registered office tablet, and on any device that allowed the camera once), the screen stays awake, and after 45 seconds with nobody in front of it the scanner goes to standby and scans more slowly until a face appears.
- The person taps their punch type (Time in, Lunch out, Lunch in or Time out), then looks at the camera. Nothing is chosen for them, and the choice clears after one punch (or after 45 seconds), so the next person never inherits it. If someone is recognized before choosing, the boxes light up and they are asked to tap one.
- **How faces are matched (v4.8):** a face is compared with each student's 3 closest samples (one wrong sample cannot decide), and it must be clearly closer to one student than to the next. Two people the camera finds too alike are refused ("not recognized") instead of being mixed up. When you upload photos or use the camera, photos that do not match the others are skipped, and if the face looks like another registered student (or not like this student's registered face) you are asked to confirm first. **Students → Check faces** removes face samples that belong to someone else (a backup is made first) and lists students who look alike to the camera; register those again with the office camera.
- **Face not recognized?** Sign in as admin on the punching device and have the person look at the camera: it shows the closest match and an **Add this face** button. Pick the right student and the face from this camera is added, so they are recognized from then on. Each punch also teaches the system a little more (up to 12 samples per person). Match strictness defaults to 0.55 (Settings → Face punching).
- **Manual time entry (admin):** Punch → Manual time entry. Pick the student (it remembers the last one, e.g. yourself), the date, the punch type and the time (or tap Now), then Save. No face check. It warns before replacing a time or saving one out of order, and refuses future times. Typed times show a small ✎ in the Today list and the Month log, not on the printed DTR.
- **Students' own page (My hours):** Students → *My hours link* gives each student a private link (no password). On their phone it shows their hours, progress, estimated finish date and every day of the month, and lets them print their DTR. *Make a new link* stops the old one working (lost phone, shared by mistake).
- **Correction requests and leave:** from My hours a student can *Request a correction* (forgot to punch, wrong type) or *File a leave* (sick leave or leave). Requests appear at the top of the admin's Today list, where the admin or the supervisor taps **Approve** or **Decline** (with an optional note). Approved corrections are added to the log with a ✎; approved leave marks the work days as LEAVE or SICK LEAVE (days that already have punches are left alone). Everything is recorded in the change history.
- **Holidays (Settings → Holidays):** add a holiday once and every student's DTR shows HOLIDAY that day, with no hours expected.
- **Install as an app:** Settings → This device → *Install DARTime as an app* (Android, Chrome, Edge), or on iPhone: Safari → Share → *Add to Home Screen*. Students get the same button on their My hours page. The office tablet's screen stays on while the camera runs.
- **No internet?** The office tablet keeps punches made while the internet is down (it says "Saved offline") and sends them by itself when it is back, with the time each punch really happened. Keep the page open during the outage.
- **Missing Time out:** the admin's Today list shows anyone who timed in but never timed out on an earlier day, with **Add Time out** to fix it. The Month log marks those days too.
- **Supervisor login (Settings → Supervisor login):** a separate, read-only login for the DAR supervisor. They see Today, the Month log, the change history and the DTR, and can **Approve** each student's month. An approved month is locked for the admin (and the server refuses changes) until the supervisor reopens it.
- **Change history:** every face punch, typed time, edit, removal, approval, device and settings change is recorded with who and when. Month log → *Changes this month*, or Settings → *Change history* for everything.
- **Daily backups (Settings → Daily backups):** the server saves a copy of all students, times and settings every day (last 30 kept), and before any restore or erase. Each backup has **Excel** (a readable copy: summary, all records, one sheet per student) and **Restore file** (.json, only for putting the data back). Or tap *Back up now*. DTR form → **Print all students** prints every DTR for the month at once.
- **Blink check:** Settings → Face punching → *Require one blink first* stops a photo held up to the camera. Use *Test blink on this camera* first, and keep it on only if your blink is seen.
- **Wrong punch?** As admin, open Punch → Today: every punch shows as a chip with an ×. Tap it, confirm, and the punch is removed; the person can punch again right away. Older days: Month log → clear that time box (or × clears the whole day, with a confirm).
- The result card shows the photo, what was recorded, hours today and OJT progress. It can also speak the result (Settings → This device), after the first tap on the screen.
- Open kiosks update themselves: when a new version is deployed, they reload by themselves the next time nobody is using them.
- The design is a dark HUD in DAR green and gold, and its glow follows the time of day.
- Face models load from the internet (jsDelivr) when the page opens. For offline use run `sh download-models.sh` (or `download-models.ps1` on Windows) and redeploy.
- The camera needs `https://` or `localhost`.
- Faces are biometric data. Get each student's consent (Data Privacy Act, RA 10173) and delete them when the OJT ends.
- Face recognition can be fooled by a photo of a person. Turn on *Require a blink* in Settings to make that harder.
- Backups: Settings → Backup downloads everything except punch photos.

## Live view (/live)

Open **https://your-app/live** (or Settings → Kiosk devices → *Open live view*) and sign in as admin or supervisor, or with the owner's private login below. It shows:

- the office tablet's camera, live (a few frames a second), with the punch type the person chose;
- every punch attempt the moment it happens, with the photo the tablet took: recorded, not recognized, already punched;
- today's punches and the on duty / on lunch / done counters.

The tablet sends pictures only while someone has /live open (otherwise it just checks in every 4 seconds), and it shows **Live view on** above the camera while it does, so students know. Nothing from the live picture is stored. Only registered kiosk devices can send a picture, and up to 10 people can watch at once.

**Owner's private live-view login:** in Railway → your app service → **Variables**, add `LIVE_USER` and `LIVE_PASSWORD`. That login works on /live only (not on the admin page), it opens nothing else, and the admin cannot see, change or remove it: it is not in Settings, not in the database the app shows, and its sign-ins are not written to the change history. Change or remove it only from those variables. The tablet still shows **Live view on** while you watch.

## Kiosk lock and install as an app

- **Install:** open the site on the office tablet in Chrome and use Install app / Add to Home Screen. It opens full screen like a normal app.
- **Only the office device can punch (on by default):** every phone or computer that is not registered sees **Locked** under the camera, gets no face data, and the server refuses its punches. To set up the office tablet once: open DARTime on it, tap **Use this device for punching** (under the Locked card, or in Settings → Kiosk devices) and sign in as admin. You can register more than one device, remove devices, or turn the lock off in Settings → Kiosk devices.
