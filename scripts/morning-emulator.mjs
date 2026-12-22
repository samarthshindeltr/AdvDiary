// Node 24. Run only with the local Firestore emulator and demo config.
// firebase emulators:exec --only firestore --project demo-advdiary "node scripts/morning-emulator.mjs"
// Requires @firebase/rules-unit-testing as used in the existing emulator workflow.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import {
  collection, disableNetwork, doc, enableNetwork, limit, onSnapshot,
  orderBy, query, serverTimestamp, updateDoc, writeBatch,
} from "firebase/firestore";
import { diaryCasesQuery } from "../src/lib/diary-queries.mjs";
import { createDiaryTracker } from "../src/lib/diary-status.ts";
import { buildDocketSummary } from "../src/lib/docket.ts";

const projectId = "demo-advdiary";
assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? "", /^(localhost|127\.0\.0\.1):\d+$/);
assert.equal(process.env.GCLOUD_PROJECT, projectId);
const owners = Array.from({ length: 100 }, (_, i) => "senior-" + i);
const matters = Array.from({ length: 35 }, (_, i) => "case-" + i);
const juniors = 10;
const day = "2027-01-01";
const tomorrow = "2027-01-02";
const env = await initializeTestEnvironment({
  projectId, firestore: { rules: readFileSync("firestore.rules", "utf8") },
});
const unsubscribe = [];
let failure;

async function seed() {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (let start = 0; start < owners.length; start += 5) {
      const batch = writeBatch(db);
      for (const ws of owners.slice(start, start + 5)) {
        const root = "users/" + ws;
        if (owners.indexOf(ws) < juniors) {
          batch.set(doc(db, "casePrivacyAudits", ws), { feeFieldsRemoved: true });
          batch.set(doc(db, "workspaces", ws, "members", "junior-" + ws), {
            role: "junior", status: "active", workspaceId: ws, uid: "junior-" + ws,
          });
        }
        batch.set(doc(db, root, "caseActivity", "a"), { createdAt: serverTimestamp(), ownerId: ws });
        for (const [i, id] of matters.entries()) {
          batch.set(doc(db, root, "cases", id), {
            ownerId: ws, clientName: "Synthetic " + i, status: "Active", deletedAt: null,
            nextHearingDate: i % 2 ? day : null, ...(i ? { createdAt: serverTimestamp() } : {}),
          });
          batch.set(doc(db, root, "hearings", id), {
            ownerId: ws, caseId: id, date: day, completed: false,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }
  });
}

function connect(ws, uid) {
  const db = env.authenticatedContext(uid, { email_verified: true, email: uid + "@example.com" }).firestore();
  const session = { db, ws, tracker: createDiaryTracker() };
  const source = name => collection(db, "users", ws, name);
  const queries = {
    cases: diaryCasesQuery(source("cases")),
    hearings: query(source("hearings"), orderBy("date", "asc")),
    activity: query(source("caseActivity"), orderBy("createdAt", "desc"), limit(50)),
  };
  for (const [name, q] of Object.entries(queries)) {
    unsubscribe.push(onSnapshot(q, { includeMetadataChanges: true }, snap => {
      if (name !== "activity") session.tracker.update(name, snap.metadata);
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      session[name] = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    }, err => { failure = err; }));
  }
  return session;
}

async function until(label, condition) {
  const deadline = Date.now() + 120000;
  while (!condition()) {
    if (failure) throw failure;
    if (Date.now() > deadline) throw new Error("Timed out during " + label);
    await delay(25);
  }
  if (failure) throw failure;
}

function check(session, changed) {
  const { cases, hearings, activity, ws, tracker } = session;
  assert.ok(tracker.complete());
  assert.equal(cases.length, matters.length);
  assert.equal(hearings.length, matters.length);
  assert.equal(activity.length, 1);
  assert.ok([...cases, ...hearings, ...activity].every(row => row.ownerId === ws));
  const docket = buildDocketSummary(cases, hearings, new Date(2027, 0, 1));
  const expected = changed ? matters.slice(1) : [...matters];
  assert.deepEqual(docket.today.map(item => item.c.id).sort(), expected.sort());
  assert.deepEqual(docket.tomorrow.map(item => item.c.id), changed ? [matters[0]] : []);
  assert.equal(docket.all.length, matters.length);
}

try {
  await seed();
  const seniors = owners.map(ws => connect(ws, ws));
  const team = owners.slice(0, juniors).map(ws => connect(ws, "junior-" + ws));
  const sessions = [...seniors, ...team];
  const ready = s => s.tracker.complete() && s.activity;
  await until("opening diaries", () => sessions.every(ready));
  sessions.forEach(s => check(s, false));
  console.log("PASS initial lists across %d sessions, %d listeners, 35 matters each", sessions.length, unsubscribe.length);
  await Promise.all(team.map(s => disableNetwork(s.db)));
  await until("offline status", () => team.every(s => !s.tracker.complete()));
  await Promise.all(seniors.map(({ db, ws }) => updateDoc(doc(db, "users", ws, "hearings", matters[0]), {
    date: tomorrow, updatedAt: serverTimestamp(), updatedByUid: ws,
  })));
  const moved = s => ready(s) && s.hearings.some(h => h.id === matters[0] && h.date === tomorrow);
  await until("senior confirmations", () => seniors.every(moved));
  seniors.forEach(s => check(s, true));
  assert.ok(team.every(s => !s.tracker.complete()));
  console.log("PASS 100 reschedules, 10 disconnected junior sessions remain unconfirmed");
  await Promise.all(team.map(s => enableNetwork(s.db)));
  await until("junior reconnects", () => sessions.every(moved));
  sessions.forEach(s => check(s, true));
  console.log("PASS all sessions match expected case IDs after reconnect, 34 today and 1 tomorrow");
} finally {
  unsubscribe.forEach(stop => stop());
  await env.cleanup();
}
