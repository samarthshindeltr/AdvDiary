# ADV-Diary Performance & Firebase Capacity Analysis

## 1. Measured Benchmarks
- **200-Case Production Benchmark (with Phase A `PAGE_SIZE = 50` on `7624d0c`):**
  - Desktop (`1280×818`) `/cases`: DCL `199 ms`, initial 50-row render `871 ms`, pagination `~2.9–3.4 s`, search `0.50–0.64 s`, `0` console/Firestore errors.
  - Mobile (`390×844`) `/cases`: DCL `79 ms`, initial 50-card render `2,080 ms`, pagination `~1.7–1.9 s`, `0` horizontal overflow.
- **Node Scaling Benchmark (`fix/critical-diary-reliability`, up to `1,000` cases / `5,000` hearings):**
  - `50` cases / `50` hearings: `docketMs = 7.96 ms`, `calendarMs = 0.58 ms`, `outboxMs = 0.13 ms`, `heap = 24.4 MB`
  - `200` cases / `200` hearings: `docketMs = 0.92 ms`, `calendarMs = 1.74 ms`, `outboxMs = 0.01 ms`, `heap = 26.7 MB`
  - `500` cases / `500` hearings: `docketMs = 1.71 ms`, `calendarMs = 1.08 ms`, `outboxMs = 0.01 ms`, `heap = 28.5 MB`
  - `1,000` cases / `5,000` hearings: `docketMs = 4.62 ms`, `calendarMs = 2.85 ms`, `outboxMs = 0.01 ms`, `heap = 34.6 MB`

## 2. Firebase Spark Quota Planning (50,000 Reads / 20,000 Writes / 20,000 Deletes per Day)
`store.tsx` uses workspace-wide `onSnapshot` listeners (`cases`, `hearings`, `caseActivity` `limit(50)`). Client-side pagination does **not** reduce initial Firestore reads on cold start or >30 min reconnects.

Assuming `300` avg cases + `300` hearings + `50` activity docs per workspace (`~650` docs per cold-start session, `2` cold starts/device switches per day, `20` daily edits × `3` writes/reads):

| Daily Active Users | Cold-Start Reads / Day | Incremental & Rule Reads / Day | Total Est. Reads / Day | Spark 50K Read Headroom |
|---:|---:|---:|---:|---|
| 2 users | 2,600 | 300 | ~2,900 | Safe (5.8%) |
| 5 users | 6,500 | 750 | ~7,250 | Safe (14.5%) |
| 25 users | 32,500 | 3,750 | ~36,250 | Tight (72.5%) |
| 50 users | 65,000 | 7,500 | ~72,500 | **Exceeds 50K Spark limit** |
| 100 users | 130,000 | 15,000 | ~145,000 | **Requires Blaze + server pagination** |

**Blaze / Optimization Triggers:** Migrate `/cases` to `getCasesPage()` + server-side `deletedAt == null` filtering and upgrade to Blaze before exceeding `~25` daily active advocates or `~30,000` daily reads.
