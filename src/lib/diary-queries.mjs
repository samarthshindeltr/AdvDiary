import { documentId, orderBy, query } from "firebase/firestore";

/**
 * Legacy cases may predate createdAt. Ordering by that field in Firestore
 * removes those cases and, indirectly, their hearings from the entire diary.
 * @param {import("firebase/firestore").CollectionReference} cases
 */
export function diaryCasesQuery(cases) {
  return query(cases, orderBy(documentId(), "asc"));
}
