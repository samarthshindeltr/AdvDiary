# ADV-Diary Emergency Rollback & Manual Diary Procedure

## 1. Web App Rollback (Vercel)
- **Previous known-good production deployment:** `GR6E4xdkqDyWgoLbpB39Ncz32K9X` (commit `7624d0c3e59a8219e39a28cd4d7133eb79833aa8`).
- **Action:** In Vercel Dashboard (`adv-diary`) → **Deployments** → select `GR6E4xdkqDyWgoLbpB39Ncz32K9X` → **Instant Rollback** (or revert PR #6 on `main`).
- Do **not** erase Firestore collections during a web rollback.

## 2. Firestore Rules Rollback
- **Previous known-good Ruleset ID:** `33ffbfc0-5cc9-439b-911a-0fd59f3ca3d7` (SHA-256 `9510cc41a0992f8bb3ced75f04f53490d926ef674921d513f7ae6291710d9fb1`).
- **Action:** In Firebase Console (`adv-diary-100ff`) → **Firestore → Rules → Version history** → select Ruleset `33ffbfc0-5cc9-439b-911a-0fd59f3ca3d7` → **Restore / Publish**, or deploy `firestore.rules` from `7624d0c`.

## 3. Database Recovery from Encrypted Pilot Backup (`scripts/pilot-restore.mjs`)
1. Decrypt the latest verified archive privately in a trusted terminal:
   `gpg --decrypt ~/AdvDiary-YYYY-MM-DDTHHMMSSZ.json.gpg > /tmp/restore.json`
2. Rehearse against local Firestore Emulator first (`demo-advdiary`, `127.0.0.1:8080`):
   `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/pilot-restore.mjs /tmp/restore.json --dry-run`
   `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/pilot-restore.mjs /tmp/restore.json`
3. Shred/delete `/tmp/restore.json` immediately after verification.

## 4. Emergency Manual Diary Procedure
- Advocates should keep their latest **Export Verified Backup** (`advdiary-backup-YYYY-MM-DD.json`) and daily **Hearing PDF** saved locally before court hours so daily cause-list matters remain accessible even during total network/cloud outages.
