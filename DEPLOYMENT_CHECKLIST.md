# ADV-Diary Deployment Checklist (PR #6)

## Compatibility Matrix
| Web App Version | Firestore Rules | Compatibility |
|---|---|---|
| Old (`main` `7624d0c`) | Old (`main` `33ffbfc0`) | Compatible |
| Old (`main` `7624d0c`) | New (`PR #6`) | **Breaks un-cleared Juniors** until `casePrivacyAudits` is written |
| New (`PR #6` `b9add87`) | Old (`main` `33ffbfc0`) | Compatible (client waits cleanly for listeners) |
| New (`PR #6` `b9add87`) | New (`PR #6`) | Target state (requires `casePrivacyAudits` for Junior workspaces) |

## Safe Rollout Sequence
1. **Verify encrypted backup:** Confirm latest `AdvDiary-*.json.gpg` from `python3 scripts/pilot-backup.py --production-read-only` is stored safely.
2. **Audit & grant privacy clearance in Cloud Shell (BEFORE deploying rules):**
   - `node scripts/check-case-privacy.mjs --production-read-only` (must show `legacyFeeCases: 0`).
   - For each workspace with active/planned Junior members:
     `node scripts/grant-privacy-clearance.mjs --project=adv-diary-100ff --workspace=<wsId> --execute`
3. **Deploy Firestore Rules (`adv-diary-100ff`):**
   - `firebase deploy --only firestore:rules --project adv-diary-100ff`
4. **Merge PR #6 into `main`:**
   - Confirm CI `Firestore Emulator Security & Reliability CI` is green, then merge PR #6 (`fix/critical-diary-reliability` → `main`).
5. **Verify automatic Vercel Production deployment:**
   - Confirm deployment status `Ready` on https://adv-diary-snowy.vercel.app/, verify security headers, Senior & Junior auth, and smoke-test `/today`, `/tomorrow`, `/cases`, `/fees`.
6. **Optional Firebase Hosting sync (if used):** `firebase deploy --only hosting --project adv-diary-100ff`.
