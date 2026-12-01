# Match Day Blockers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match Day shows every match that blocks a waiting match or a court, how old it is, with a link to open it; archived divisions and competitions stop blocking.

**Architecture:** One SQL predicate removes archived matches from every "who is held" read. A new server module lists every blocker from the same held-match facts that `whoIsBusy` judges by. The wire carries the list for editors only, and one client component renders it behind a Show button.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` before app code), postgres.js with RLS tenant transactions, zod, vitest (`environment: "node"`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-match-day-blockers-design.md`. Read it with this plan.

## Global Constraints

- Work only in `/Users/ashokhein/github/seazn.club/.claude/worktrees/match-day-blockers`. Prefix every command with `cd <that path>... &&`.
- No auto-release, no new "end match" action, no "Needs you" row, no scoring-pad start change.
- Match Day code responses gain **no** field. `capture-schemas.ts` does not change.
- Viewers and API keys get `blockers: []` and `in_use_blockers: []` from the server.
- Read `apps/web/src/server/MODULARIZATION.md` before server edits. New server code goes in `match-day-blockers.ts`, not into `match-day.ts`.
- No query per blocker: activity times are one batched query.
- All new strings in `en`, `es`, `fr`, `nl` `ui.json`; then `npm run i18n:gen-keys` and `npm run i18n:check` at repo root.
- Scoped tests only. Never the full suite, never a bare `next build`. Local env and DB: skill `seazn-local-env`.
- Judge vitest from `--reporter=json --outputFile`, and confirm `.testResults[].name` are inside the worktree. A skipped DB suite (no `DATABASE_URL`) is a failure.
- Mutate each new guard once and see a test go red.

## Review Focus

1. A blocker is finished while its list is open: after the next poll the row is gone and the match is callable. (Task 4)
2. A Match Day code asks for candidates on a blocked day: same keys as before, no other competition's name. (Task 2)
3. A blocker with no score event, call or kick-off: no date, never "Invalid Date". (Task 3)
4. Activity at 23:30 yesterday in the organisation's zone, already "today" in UTC: shows a date, not a time. (Task 3)
5. Long competition, division and player names at 320px: no horizontal page scroll. (Task 4)

---

### Task 1: Archived matches stop blocking

**Files** (under `apps/web/src/server/usecases/`):
- Create: `match-day-blockers.ts`
- Modify: `match-day-call.ts` (the court-busy query in `assertCallable`; `heldMatches`), `match-day.ts` (the `holders` query in `readBoard`)
- Test: `__tests__/match-day-blockers.test.ts` (new, DB; seed with `_match-day-seed.ts`)

**Interfaces:**
- Produces: `notArchivedSql(exec: Tx, divisionIdColumn: postgres.Fragment)`, a fragment true when that division has `archived_at is null` and its competition has `status <> 'archived'`.

- [ ] **Step 1: Write the failing tests.** Seed a second competition in the same org holding (a) an in-play match on court c1 sharing a person with a waiting match, and (b) a live call. Three cases: `unarchived`, `division archived`, `competition archived`. For each assert all three reads:
  - `matchDayCandidates(...)`: unarchived ⇒ `blocked` not null; archived ⇒ `null`.
  - view court state: unarchived ⇒ `in_use_elsewhere`; archived ⇒ `free`.
  - `callFixtureToCourt(...)`: unarchived ⇒ rejects `PLAYER_BUSY` / `COURT_BUSY`; archived ⇒ resolves.
  The unarchived case is the positive pair: it must fail if the seed stops blocking.
- [ ] **Step 2: Run** `cd apps/web && npx vitest run src/server/usecases/__tests__/match-day-blockers.test.ts --reporter=json --outputFile=/tmp/mdb.json`. Expected: archived cases fail, unarchived pass.
- [ ] **Step 3: Implement** the predicate and apply it to both arms (in play, called) of all three queries.
- [ ] **Step 4: Run** that file plus `match-day.test.ts`, `match-day-call.test.ts`, `match-day-code-view.test.ts`, `match-day-code-call.test.ts`. Expected: all pass, none skipped. Then remove the predicate from one query at a time; each removal turns a test red.
- [ ] **Step 5: Commit** `fix: archived divisions and competitions no longer block Match Day`

### Task 2: Blocker data on the wire, editors only

**Files** (under `apps/web/src/`):
- Modify: `lib/match-day/types.ts`, `lib/match-day/view.ts` (`matchDayForReader`, new `candidatesForReader`, `isCandidateList` shape check), `server/api-v1/schemas/fixtures.ts`, `server/api-v1/openapi.ts` (description text), `server/usecases/match-day-blockers.ts`, `server/usecases/match-day-call.ts`, `server/usecases/match-day.ts`, `server/usecases/match-day-code-call.ts` (only if it spreads `blocked`: it must pick fields), `app/api/v1/competitions/[id]/match-day/candidates/route.ts`
- Regenerate: `openapi/v1.json`, `openapi/v1.public.json`
- Test: `server/usecases/__tests__/match-day-blockers.test.ts`, `lib/match-day/__tests__/reader-strip.test.ts`

**Interfaces:**
- Consumes: `notArchivedSql` (Task 1).
- Produces, in `lib/match-day/types.ts`:

```ts
export interface MatchDayBlockerActivity { kind: "scored" | "called" | "started"; at: string }
export interface MatchDayBlocker {
  fixture_id: string;
  competition_name: string;
  division_name: string;
  fixture_no: number;
  court_name: string | null;
  path: string; // routes.fixture(org, comp, div, fixture_no)
  held: "playing" | "called";
  activity: MatchDayBlockerActivity | null;
  home: string | null;
  away: string | null;
  /** The waiting match's people held here; empty on a court's list. An entrant-only side: both names are the entrant's. */
  people: { person_name: string; entrant_name: string }[];
}
```

- `MatchDayCandidate.blocked` gains `blockers: MatchDayBlocker[]`; `MatchDayCourt` gains `in_use_blockers: MatchDayBlocker[]` (empty unless `in_use_elsewhere`).
- `candidatesForReader(list: MatchDayCandidate[], canEdit: boolean): MatchDayCandidate[]`.
- `match-day-blockers.ts`: `candidateBlockers(tx, fixtures): Promise<Map<string, MatchDayBlocker[]>>` and `courtBlockers(tx, courtIds: string[]): Promise<Map<string, MatchDayBlocker[]>>`.

- [ ] **Step 1: Write the failing tests.**
  - Three in-play matches hold one candidate (one through the entrant itself, two through team rosters) ⇒ `blockers.length === 3`, one per match, ordered by `activity.at` ascending, null activity last, ties by `fixture_id`.
  - One held match with two of the candidate's people ⇒ one blocker, `people.length === 2`.
  - Entrant with no members ⇒ `people[0].person_name === people[0].entrant_name`.
  - Activity: score events ⇒ `scored` with the latest `recorded_at`; called, no events ⇒ `called` with `called_at`; in play, no events, kick-off ⇒ `started`; none ⇒ `null`.
  - Parity: over every candidate seeded, `blocked !== null` exactly when the judge's blocker list is non-empty; assert the number checked is above zero and includes both kinds.
  - A court held elsewhere by two matches ⇒ `in_use_blockers.length === 2`.
  - Strip: for every role in `ORG_ROLES` plus `null`, a non-editor gets `[]` from both `matchDayForReader` and `candidatesForReader`, while `person_name`, `court_name`, `in_use_by` stay. An editor keeps both lists.
  - Code door: `candidatesForCode` result parses with the unchanged strict capture schema, and its JSON does not contain the other competition's name.
- [ ] **Step 2: Run** the two test files. Expected: FAIL (missing fields).
- [ ] **Step 3: Implement.** Move the held-match read so `whoIsBusy` and `candidateBlockers` share one source (a held match blocks when it is not the candidate and shares a person or an entrant). `whoIsBusy`'s answer does not change. Build blockers in `matchDayCandidates` and the view, not in `candidatesIn`, so the code door never reads them. The candidates route applies `candidatesForReader(…, isEditorRole(auth.role))`.
- [ ] **Step 4: Run** the Task 1 file set, `reader-strip.test.ts`, `match-day-candidates-division.test.ts`, `match-day-code-door.test.ts`; `npm run openapi:gen` (root); `cd apps/web && npm run typecheck`. Expected: pass. Mutate: skip each strip once, each goes red.
- [ ] **Step 5: Commit** `feat: Match Day lists every blocking match for editors`

### Task 3: Show the blockers

Invoke the `frontend-design` skill. Use the house theme.

**Files** (under `apps/web/src/`):
- Create: `lib/match-day/blockers.ts`, `components/v2/match-day/blocker-list.tsx`, `lib/match-day/__tests__/blockers.test.ts`
- Modify: `components/v2/match-day/candidate-list.tsx` (`CandidateRows`), `components/v2/match-day/court-focus.tsx` (the `in_use_elsewhere` panel), `dictionaries/{en,es,fr,nl}/ui.json`, `lib/i18n-keys.ts` (generated)
- Test: also `components/v2/match-day/__tests__/match-day-ssr.test.tsx`

**Interfaces:**
- Consumes: `MatchDayBlocker` (Task 2).
- Produces: `interface BlockerClock { locale: string; tz: string; now: string }`; `blockerWhen(dict, activity, clock): string | null`; `blockerSummary(dict, blockers, clock): string`; `<BlockerList ctx blockers testId="md-blockers" />` with rows `data-testid="md-blocker"`.

**English copy** (keys under `matchDay.blockers.`):
`count.one` "In {count} unfinished match", `count.other` "In {count} unfinished matches", `since` "since {date}", `oldest` "oldest {date}", `activeToday` "active today", `show` "Show", `hide` "Hide", `open` "Open", `openLabel` "Open {match}", `noCourt` "No court", `ref` "{competition} · {division} #{no}", `playingFor` "{person}, playing for {entrant}", `scored` "Last scored {when}", `called` "Called {when}", `started` "Started {when}".

For a court, the count line reads from `court.count.one` "{count} unfinished match on this court" and `court.count.other` "{count} unfinished matches on this court".

- [ ] **Step 1: Write the failing tests** (`clock = { locale: "en", tz: "Europe/Amsterdam", now: "2026-12-01T14:00:00Z" }`). Expected dates come from `fmtPublicDate`/`fmtPublicTime` in `lib/format.ts`; add the year only when it is not `now`'s year in `tz`.
  - `blockerWhen`: today ⇒ time; earlier this year ⇒ day and month; last year ⇒ includes `2025`; `null` ⇒ `null`; `2026-11-30T22:30:00Z` (23:30 on 30 Nov in Amsterdam) with `now` `2026-11-30T23:15:00Z` ⇒ a date, not a time.
  - `blockerSummary`: one old ⇒ "… · since …"; three ⇒ "… · oldest …" naming the earliest; all today ⇒ "… · active today"; all `null` ⇒ the count only; no output contains "Invalid Date".
  - SSR: a candidate with blockers renders the summary and a `<button aria-expanded="false">`; a candidate with `blockers: []` renders today's `blockedReason` text and no button (positive and negative pair).
  - SSR: `people` with differing names renders `playingFor`; equal names render the name once.
- [ ] **Step 2: Run** both test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `show`/`hide` is local state in `BlockerList`; the parent rows keep their `key` by id. Show and Open are at least `min-h-11`. Names wrap (`min-w-0`, `[overflow-wrap:anywhere]`). The list sits outside the greyed `opacity-60` block. `Open` links to `blocker.path`, same tab. Court rows show both sides and no people.
- [ ] **Step 4: Run** both test files, `npm run i18n:gen-keys`, `npm run i18n:check`, `cd apps/web && npm run typecheck`, and lint the changed files with `rtk proxy`. Expected: pass.
- [ ] **Step 5: Commit** `feat: show what is blocking a match or court on Match Day`

### Task 4: Walkthrough, help, visual check

**Files:**
- Create: `apps/web/e2e/walkthrough/match-day-blockers.spec.ts` (follow `match-day-organiser.spec.ts`; check `.github/workflows/e2e.yml` picks the file up)
- Modify: `apps/web/content/help/scheduling/match-day.md` (the greyed-match paragraph under "Call a match to a court"). Load skill `docs-follow-product`.

- [ ] **Step 1: Write the walkthrough.** Seed through the product: a second competition with one stuck team match sharing a player with a waiting match, and one stuck match on a court. Then, in the browser: the candidate shows the count line; Show lists the blocker; the list stays open across one poll; Open lands on its console; Abandon with a reason; go back; the candidate has a Call button and no `md-blockers`. Repeat Show on the in-use court; after abandoning, the court reads Free.
- [ ] **Step 2: Run** that spec only, against a build made through `seazn-env`. Expected: pass.
- [ ] **Step 3: Screenshot** collapsed and expanded, candidate and court, at 1280, 768 and 320 with long names; assert no horizontal page scroll, and hit-test Show and Open with `elementFromPoint`. Confirm the images differ. Serve them on local `:8765`; commit no images.
- [ ] **Step 4: Update the help page:** why a match cannot start, **Show** and **Open**, that the stuck match must be finished or abandoned, and that archiving its division or competition frees the players and courts. English only. Run the help copy tests the skill names.
- [ ] **Step 5: Commit** `test: Match Day blocker walkthrough; help`
