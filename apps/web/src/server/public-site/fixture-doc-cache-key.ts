// The Redis key of the public fixture document (`publicFixture`,
// usecases/public.ts) — ONE name for its reader and for every invalidator
// that drops it (`invalidatePublicCache` in scoring.ts, `afterScheduleWrite`
// in usecases/schedule/). Three hand-typed copies of a key that has to change
// together is how one of them gets missed.
//
// `v2` (owner decision 2026-09-16): the document's
// `match_centre.header.statusLine` changed shape — a cricket margin is now
// its own key (`matchCentre.result.runs.other`, `{ winner, runs }`) instead of
// a `{margin}` word in `regulation`. A v1 entry written before the deploy
// renders "X won" with the margin dropped on a new pod for its whole TTL, and
// during a rolling deploy an old pod reading a v2 entry prints a raw key it
// has no dictionary line for. Retiring the name isolates the two.
//
// `v3` (W2b Task 13, review M-1): the document gained the forfeit tag and
// sentence and the set sports' credited summary; a v2 entry would show a
// walkover as a bare "Forfeited" over a played 0 — 0 for its whole TTL.
//
// `v4` (per-sport overlay groups 1-2 G2, review-3 I3, 2026-12-02): every `Side` gained `masked` (R37, REQUIRED in the
// document's schema — the masking decision behind the name). A v3 entry has none, which the public overlay door would
// read as "unmasked" for the whole TTL and re-initial a masked "Arun K." to "A. K." on every card. Its Next sibling
// moved with it, `pub-fixture-v10` → `pub-fixture-v11` (`data.ts`).
//
// `v5` (privacy fix, 2027-01-01): `summary` holds no person id. A v4 entry would serve a masked player's real one for its whole TTL.
// Its Next siblings moved with it: `pub-fixture-v13`, `pub-div-v6` and `pub-comp-v2` (`data.ts`), and the schedule's Redis key
// (`division-doc-cache-keys.ts`).
//
// The `pub:v1:fixture:` prefix is kept on purpose: it is the family every
// "literal key, never through a SCAN" guard filters on.
export function publicFixtureCacheKey(fixtureId: string): string {
  return `pub:v1:fixture:v5:${fixtureId}`;
}
