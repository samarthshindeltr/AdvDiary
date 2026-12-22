# ADV-Diary Two-User Pilot Checklist

## Before Court Hours
- [ ] Sign in with Google on Desktop & Android PWA (`https://adv-diary-snowy.vercel.app/`).
- [ ] Confirm top banner shows **Online / Cloud Synced** (never rely on an **Unconfirmed** schedule as empty).
- [ ] Export a weekly **Verified Backup** (`Profile → Export Verified Backup`) and save off-device.
- [ ] Export today's **Daily Hearing PDF** before entering low-connectivity courtrooms.

## During Weak / Offline Courtroom Networks
- [ ] Add/update hearings normally; verify **Pending Sync** indicator appears.
- [ ] Reconnect after court and confirm **Online / Cloud Synced** before closing the app.
- [ ] Resolve any **Sync Conflict** dialog explicitly (**Keep Server**, **Apply My Edit**, or **Smart Merge**).

## Senior & Junior Verification
- [ ] Senior confirms `Fees` tab and client fee totals load accurately.
- [ ] Junior confirms `Fees` tab is hidden, `/fees` shows `Senior-Only Access`, and `Today` / `Tomorrow` / `Cases` match Senior's docket.

### Offline case details on the installed phone app

1. Use a test workspace. While online, create a synthetic hearing for tomorrow. Wait for Cloud Synced and confirm the date under Tomorrow. Leave its detail page unopened.
2. Close the app, turn off Wi-Fi and mobile data, then reopen the app. Tap the saved case under Tomorrow.
3. Verify the client, case number, hearing date and notes against the online copy. Expect an offline warning. Check Back, reopen the case, and reload while offline.
4. Reconnect. Confirm the warning clears after sync and the hearing appears exactly once. Repeat as the linked Junior and confirm fees remain hidden.
5. Still offline in a separate run, switch from Tomorrow to Cases, Calendar, then Cases again. Verify the saved list remains available with no loading screen between tabs. Record tap-to-display time and device model. With remote debugging, confirm performance.timeOrigin stays the same across tab changes. Reload offline, reconnect, and verify Cloud Synced.
