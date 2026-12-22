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

### Junior sign-in and denied reads

- In a fresh browser profile start on /fees as a linked Junior. Verify restricted fees, the correct workspace, and a known hearing under Tomorrow after the server confirms the schedule. Reload and repeat. Check a Senior sign-in in the same browser after signing out.
- In the Firestore emulator only, use a synthetic active Junior with a missing case privacy clearance. Confirm that Cases reports denied access and the schedule remains unconfirmed through Retry Sync. Restore the synthetic clearance, retry, and verify the known case and hearing return with no pending errors. Never remove live clearances to run this test.
- If access fails, record the source label, route, role and build, without client data or session tokens.

### Switching accounts in two tabs

Use a test profile with synthetic cases and no pending edits. Both tabs share one
Firebase login. Use separate browser profiles for simultaneous different accounts.

1. Sign in as Senior on /fees in tab A. Open tab B on /fees in the same profile.
2. Sign out in B. Both tabs must return to login and hide all case and fee data.
3. In B sign in as the linked Junior. Both tabs must restrict fees, confirm the
   same known hearing, and stay synced through reload. Check for access errors.
4. Repeat for Senior, then Junior. Repeat with both tabs open before first login.
5. For an upgrade, finish syncing edits and close every old tab and installed
   app window before reopening online. Keep site storage intact.
