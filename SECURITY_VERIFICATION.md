# ADV-Diary Security Verification

## 1. Firestore Security Rules (`firestore.rules` in PR #6)
- **Senior-only financial isolation:** `caseFinances` allows read/write only for `isWorkspaceOwner(workspaceId)` with `hasVerifiedEmail()`.
- **Shared case privacy gate:** `cases` `allow list` requires `isWorkspaceOwner(workspaceId) || canReadAuditedCases(workspaceId)`; `allow get` / `allow update` additionally require `hasNoLegacyFees(resource.data)` (`!data.keys().hasAny(['fee', 'feesPaid'])`).
- **Audit anti-forgery:** `match /casePrivacyAudits/{workspaceId} { allow read, write: if false; }` — clients cannot create, read, or modify clearance markers.
- **Junior revocation:** Revoking/removing `workspaces/{workspaceId}/members/{uid}` or deleting `casePrivacyAudits/{workspaceId}` immediately blocks Junior reads and writes at the Rules layer.

## 2. Workspace Clearance & Onboarding Procedure (Spark Plan)
Because `casePrivacyAudits/{workspaceId}` is admin-only (`allow read, write: if false;`) and Spark has no Cloud Functions:
1. Run read-only audit: `node scripts/check-case-privacy.mjs --production-read-only`
2. Dry-run clearance for a verified clean workspace:
   `node scripts/grant-privacy-clearance.mjs --project=adv-diary-100ff --workspace=<workspaceId>`
3. Execute clearance (only when `legacyFeeCases === 0`):
   `node scripts/grant-privacy-clearance.mjs --project=adv-diary-100ff --workspace=<workspaceId> --execute`
4. Revoke clearance if needed (e.g., after an unverified import):
   `node scripts/grant-privacy-clearance.mjs --project=adv-diary-100ff --workspace=<workspaceId> --revoke --execute`

## 3. Client-Side & Cache Isolation
- `DataProvider` scopes all slices (`baseCases`, `baseHearings`, `baseFinances`, `outbox`, `conflicts`) by `${user.uid}:${workspaceId}` and strips `fee`/`feesPaid` for Junior sessions.
- `SmartNotificationProvider` scopes notification history and preferences by `${workspaceId}:${userId}` and emits aggregate counts only (zero PII, zero financial fields).
- `npm audit --omit=dev`: `0` critical/high advisories; `2` moderate (`semver` inside `@serwist/next` build tooling).
