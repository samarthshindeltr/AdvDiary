# ADV-Diary Backup, Security & Recovery Guide

## 1. Database & Hosting Separation
- **Database**: Cloud Firestore (`users/{uid}/cases/{caseId}/hearings/{hId}` and `profiles/{uid}`).
- **Static Hosting**: Next.js static export (`output: 'export'` / `out/`) hosted independently (e.g., Vercel or static web host).
- Website crashes, redeployments, cache clears, logouts (`signOut`), or repository rebuilds **cannot delete or modify Cloud Firestore records**.

---

## 2. Backup Systems & Storage Locations

### A. Free / Included In-App Verified Backup System (Active)
- **Trigger**: User-triggered export from **Profile & Settings -> Data Protection & Backups -> Export Verified Backup** (`src/app/profile/page.tsx`, `src/lib/backup.ts`).
- **Reminder Cadence**: Automatic in-app reminder flags **Backup Due** every **7 days** (tracked in `localStorage` under `advdiary-backup-meta-v1`). *(This is a client-side reminder only, not an unattended server cron job.)*
- **Backup Contents**: Active/closed cases (`clientName`, `caseName`, `caseNumber`, `court`, `clientPhone`, `oppositeParty`, `caseType`, `stage`, `cnrNumber`, `notes`, `nextHearingDate`), full fee records (`fee`, `feesPaid`), and all linked hearing records (`date`, `notes`, `result`, `completed`), sealed with a **SHA-256 checksum** (`advdiary-backup-v1`).
- **Storage Location**: Downloaded locally to the user's device (`advdiary-backup-YYYY-MM-DD.json`) so the user can store copies in Google Drive, external storage, or offline archives completely separate from hosting.

### B. Firebase Managed Scheduled Backups (Requires Paid Blaze Plan)
- Official Google Cloud / Firebase **Managed Scheduled Firestore Backups** (`gcloud firestore backups schedules create`) and automated **Cloud Storage Exports** (`gcloud firestore export`) **require the Firebase Blaze (pay-as-you-go) plan** and a Cloud Storage bucket + IAM billing configuration.
- Because the project is kept free of unnecessary paid services, server-side scheduled Cloud Firestore backups are **NOT configured** unless the Firebase project is upgraded to Blaze.

---

## 3. Security Rules Protections (`firestore.rules`)
- Default deny on all unmatched collections (`allow read, write: if false`).
- Strict user ownership (`request.auth != null && request.auth.uid == uid`) for all `profiles/{uid}`, `users/{uid}/cases/{caseId}`, and `hearings/{hId}` documents.
- **No hard delete on cases or profiles**: `allow delete: if false;` on `cases` and `profiles`; cases use soft deletion (`deletedAt`) only after in-app confirmation.
- Immutable `ownerId`, `members`, `memberIds`, and `createdAt` on updates (`affectedKeys()` guard).
- Explicit field whitelist (`hasOnlyFields`) and type/length bounds on strings, dates, and non-negative fees (`<= 1,000,000,000`).

---

## 4. Conflict-Safe Recovery Procedure
1. Open **Profile & Settings -> Data Protection & Backups -> Restore Backup (.json)**.
2. Select a saved `advdiary-backup-YYYY-MM-DD.json` file.
3. The app verifies:
   - Schema format (`advdiary-backup-v1`), required identifiers, hearing date formatting (`YYYY-MM-DD`), and non-negative fee bounds.
   - SHA-256 checksum integrity (corrupted or tampered files are rejected immediately).
4. Review the **Confirm Safe Backup Restore** summary dialog:
   - **New cases to add**: Restored without touching existing records.
   - **Older/deleted cases to restore**: Restored only if the backup timestamp (`updatedAt`) is strictly newer than the existing record, or if the existing record was soft-deleted.
   - **Newer existing cases preserved**: Any existing case or hearing with an equal or newer `updatedAt` timestamp is **never overwritten**.
5. Click **Merge & Restore** to commit safely (using Guest `localStorage` or chunked Firestore batches when signed in).

---

## 5. Multi-Device Conflict Resolution & Offline Storage Policy (`src/lib/sync.ts`)
- **Offline Storage Is Not an Independent Backup**: IndexedDB and browser `localStorage` only hold local device caches and pending outbox queues. Always export verified `.json` backups (or maintain Google Sign-In Cloud Firestore sync) for off-device safety.
- **No Silent Overwrites**: Every offline case edit records `baseUpdatedAtIso`. On reconnect (`flushOutbox`) or online updates, `DataProvider` runs a Firestore transaction comparing live server `updatedAt` against `baseUpdatedAtIso`:
  - If no concurrent server edit occurred, the update commits atomically.
  - If another device modified the case concurrently (`serverUpdatedAt > baseUpdatedAt`), the transaction aborts cleanly without overwriting the server and raises a **Sync Conflict** dialog allowing the user to **Keep Server**, **Apply My Edit**, or **Smart Merge** (which retains the higher `feesPaid` / `fee` values and combines differing notes).
- **Idempotency**: Offline `addCase` and `addHearing` mutations use client-generated UUIDs so retries never create duplicate records.

