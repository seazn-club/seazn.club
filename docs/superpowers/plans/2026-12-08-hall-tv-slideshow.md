# Hall TV slideshow channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace today's two slideshows (signed-in and public Present) with one TV channel in the court screens' look, and open it from a short `/tv/{code}` link with division ticks.

**Architecture:** The server builds one `ChannelData` from the existing slide builders (tables, brackets, results, up next), the champion rule and the court screens' match reader (live). A pure playlist turns it into scene turns. Draw-only scenes sit inside a frame on the 16:9 TV stage; one client shell runs timing and refresh for the four old addresses and the new TV link.

**Tech Stack:** Next.js (this repo's version: read `node_modules/next/dist/docs/` first), React, TypeScript 7, Node 26, Postgres + Flyway, vitest (`environment: "node"`), Playwright (CI only).

**Spec:** `docs/superpowers/specs/2026-12-08-hall-tv-slideshow-design.md` (approved). Mocks: `~/seazn-artifacts/2026-12-06_hall-tv-slideshow/index.html` (layout and mood only).

---

## How it lands

- Branch `feat/tv-slideshow` in its own worktree, cut from `main` once PR #1381 (`feat/tv-match-clock`) is merged. If it is not merged yet, cut from `feat/tv-match-clock` and rebase onto `main` when it is.
- **One PR for all nine tasks.** `main` never holds two slideshows or a half-swapped address. Tasks 1-7 add the channel beside the old board on the branch; Task 8 swaps all four addresses and deletes the old board in the same commit; Task 9 moves the browser tests and docs.
- Agents: `implementer-sonnet` then `reviewer-sonnet` per task, one whole-branch review at the end.

## What the tree says (checked on `feat/tv-match-clock`, `eebad6eb71`)

Where the design's wording does not match the code, the plan follows this list.

| # | Fact | Consequence |
|---|---|---|
| F1 | `components/tv/__tests__/scoring-qr-isolation.test.ts` forbids every slideshow and kiosk surface from importing anything under `components/tv`. Approach B cannot be built against it. | Task 8 re-cuts the guard (stricter on what matters, see there). |
| F2 | "Court screens' refresh rules" mean push with **no timer** (`use-tv-live.ts`). The design also asks for a safety read. | `useTvLive` gains `safetyMs` and `minGapMs` (Task 6). Court and wall pass neither. |
| F3 | "Reuse the slideshow's data building": `buildDivisionSlides` wants an `AuthCtx`, writes "Latest results", "Coming up" and "In play" in English, carries no time or court, lists results in stage/round order (not newest), and knows no champion or qualification cut. | Task 2 extends it. |
| F4 | The signed-in builder already masks person names (youth, consent, display policy). | The TV link may use it; a test pins that (Task 3). |
| F5 | `fixtures.finished_at` exists (V430) but is not in the public fixtures view. | Public order is read server-side for ids the public read already returned (Task 2). No new anonymous read. |
| F6 | The cut is `divisionQualification(...)` over `stage_qualification_meta(stage_id)` (works for private competitions). The champion is `divisionTitleRead` / `poolWinnersOf` (`server/public-site/champion.ts`), which also answers **joint** and **vacant**. | Task 2 calls them; it derives neither rule again. |
| F7 | `court-view.ts` keeps its match query, day gate and describer private, and reads the match clock only for the court board. | Task 3 exports two functions from it. |
| F8 | `/api/tv/{code}/view` has no cache on purpose and takes no language. The slide builders write words into the data. | The poll carries `?lang=` (Task 7); only the non-live part of the channel is cached (Task 3). |
| F9 | "~21 e2e specs" is the number of files that mention the slideshow: 11 drive the board, 6 only follow links, 4 only comment. | Appendix A. |
| F10 | `resolveTvCode` selects the column list `COLS` **from the function `tv_link_by_code`**. | The new `division_ids` column stays out of `COLS` (Task 1). |
| F11 | An anonymous screen of a private competition gets no realtime token. | A private competition's TV link polls, as its court screens do. |
| F12 | Today's signed-in board orders active divisions first; "the competition's order" is `created_at, id`. | All addresses use `created_at, id`. |
| F13 | Next free migration on `origin/main` and open PRs (#1381, #1379, #1148) is **V583**. The held branch `feat/plan-limits-event-pass` already carries a V580 that collides with main. | Use V583; re-check at rebase. |

## Decisions this plan takes

- **D1** Ticks are `tv_links.division_ids uuid[]`; `null` means all. The server stores `null` when the list covers every division, so a division added later shows.
- **D2** A division has "started" when its status is `active` or `completed`, or any match is in play or finished. The holding scene shows only when no ticked division has.
- **D3** The signed-in screen keeps English words and `R{n}` round codes (as today). The TV link uses the organisation's language or `?lang=`, and round names. Public Present is unchanged in language.
- **D4** `/tv/{code}` has no phone card (court screens have none). The four old addresses keep theirs. **Superseded, owner 2026-12-13: the phone card is removed from every address; a phone gets the TV screen.**
- **D5** Where the mocks and the design differ, the design wins: no rotation settings, no live markers on table rows, no "in 18 min", no 30-minute window on results, a table page is 8 rows, reduced motion cuts.
- **D6** Up next is one turn of at most 6 rows per division; Results is the newest plus 4.

## Owner questions (each has a default; build the default unless told otherwise)

- **O1** Public Present is cached, so the screen cannot know the server's time. Default: its Live scene shows score and period words but **no running time**. (Alternative: trust the TV's own clock.)
- **O2** The design says unknown bracket slots read "To be decided". Today they name their feeder ("Winner of Semi-finals, match 1") and tests assert it. Default: **keep feeder names**, "To be decided" only where there is none.
- **O3** The design says "no single champion" shows the final table, but a bracket can end in joint winners and has no table. Default: champion scene names **both**; a vacant title shows no champion scene; groups-only shows the final tables.
- **O4** A slideshow code shows more than a wall's code: every table, bracket and result of the ticked divisions, private competitions included, names masked. Default: build it, and the Screens card says so in words.

## Global Constraints

- **Owner 2026-12-12: no phone and no 720p for the kiosk or TV screens.** The channel is designed and verified at **1920x1080 only** (16:9 stage that scales; smaller sizes just scale, never tested, never a reason to shrink names). No phone or 1280x720 tests, screenshots or measurements for the channel or the public board. A phone keeps today's "made for a TV" card (no new work on it). The organiser's Screens card is a management page and keeps 320, 768 and 1280.
- 9 s a scene, 10 s a live match, net-line change about 600 ms; reduced motion cuts.
- **No QR of any kind and no scoring link on the channel.**
- Refresh: signed-in and TV link with `realtime`: push plus a safety read every 60 s; without: 5 s while a match is in play, 10 s otherwise. Public Present: 45 s, page `revalidate = 30`, unchanged.
- Free on every plan. Sponsor strip: signed-in and TV link, same plan rules as today (`resolveSponsors(orgId, competitionId)`); public Present: none.
- Paid organisation's brand colour and crest on the frame; the sport palette colours the scenes; one family, Archivo (`components/tv/core/tv-face.ts`).
- TV link: divisions in `setup` or archived are hidden; Up next lists today's matches only (venue day).
- Keep these test ids: `slide-bracket`, `slide-node`, `slide-reset-if-needed`, `slide-row-if-needed`, `slide-figure`, `slide-set`, `slide-page`, `kiosk-board`.
- Every user-facing string in `dictionaries/{en,es,fr,nl}`; then `npm run i18n:gen-keys` and `npm run i18n:check`. `content/help` is English only.
- Draw-only code (`components/tv/channel/**` except `channel-screen.tsx` and `use-*.ts`) imports no server module, database, `next/headers`, `next/cache` or live transport. Only `types.ts` names server types.
- Server code follows `apps/web/src/server/MODULARIZATION.md`; new modules go under `server/tv/channel/`.
- `docs/superpowers/TEST-STRATEGY.md` binds: empty case first, sequences, two sports at least, every sweep prints how many items it checked and fails on zero, each new guard is mutated once (restore from a `cp` backup, never `git checkout`).
- RULES.md asks all four test types per task. Tasks 1-6 have no screen of their own: their e2e and smoke are the ones in Task 7 (TV link) and Task 9 (old addresses).
- Scoped tests only. Never a bare `next build` (use `seazn-env`, skill `seazn-local-env`). Agents never run Playwright locally; the orchestrator dispatches `gh workflow run e2e.yml --ref feat/tv-slideshow -f specs="e2e/..."` (add `-f project=...` for walkthrough, serial or mobile files) and one full run before merge.
- Verify command (DB suites skip silently without `DATABASE_URL`, so `pending` must be 0):

```bash
cd <abs worktree>/apps/web && npx vitest run --reporter=json --outputFile=/tmp/r.json <paths>; echo EXIT=$?
jq '{total:.numTotalTests,passed:.numPassedTests,failed:.numFailedTests,pending:.numPendingTests,files:[.testResults[].name]}' /tmp/r.json
```

Plus `tsc` on touched files (scoped tsconfig) and `rtk proxy` lint, and `npm run openapi:gen && git status --porcelain` clean after any schema change.

## Review Focus

Failures a green happy path would not show. Each has a named test in its task.

1. `division_ids` slips into `COLS` and every TV link, court and wall included, stops opening (Task 1).
2. A cached scene list outlives a void, or shows yesterday's "Up next" after the venue's midnight (Task 3).
3. A TV poll answers in another language than the page, or with an unmasked name (Tasks 3 and 7).
4. A refresh removes the scene on screen and the rotation restarts, freezes or throws (Task 4).
5. At 1920x1080 a long pair name in a double elimination drops under 16 px or leaves the frame (Tasks 5 and 7).

---

### Task 1: A `slideshow` screen link with division ticks

**Files:**
- Create: `db/migration/deltas/V583__tv_slideshow_links.sql`
- Modify: `apps/web/src/server/tv/links.ts`, `screens.ts`, `screens-wire.ts`, `view-endpoint.ts`, `tv-page.ts`
- Modify: `apps/web/src/server/api-v1/schemas/tv.ts` (and its re-export in `schemas/index.ts`), `app/api/v1/competitions/[id]/tv-links/route.ts`, `.../[linkId]/route.ts`, regenerated OpenAPI file
- Test: `apps/web/src/server/tv/__tests__/links-slideshow.test.ts` (new), `screens.test.ts`, the tv-links route tests

**Interfaces — Produces:**

```ts
export type TvLinkKind = "court" | "wall" | "slideshow";
export function slideshowDivisionIds(tx: Tx, linkId: string): Promise<string[] | null>;
export function setSlideshowDivisions(auth: AuthCtx, linkId: string, divisionIds: string[] | null): Promise<{ link: TvLink; divisionIds: string[] | null }>;
export type TvScreens = {
  courts: TvScreenCourt[];
  wall: TvLink | null;
  slideshow: { link: TvLink; divisionIds: string[] | null } | null;
  divisions: { id: string; name: string }[]; // not archived, created_at then id
};
// wire: TvScreens.slideshow = { link: TvLink, division_ids: uuid[] | null } | null; TvScreens.divisions = { id, name }[]
export const SetTvDivisions = z.object({ division_ids: z.array(z.uuid()).min(1).max(200).nullable() }).strict();
// PATCH body = SetTvScoringQr | SetTvDivisions
```

Migration: widen `tv_links_kind_check` to include `slideshow`; widen `tv_links_shape` (slideshow = competition, no court, no quick match); add `division_ids uuid[] null`; checks `division_ids is null or (kind = 'slideshow' and cardinality(division_ids) > 0)` and `kind <> 'slideshow' or scoring_qr = false`; partial unique index `tv_links_one_live_slideshow` on `(competition_id) where kind = 'slideshow' and revoked_at is null`. Do not touch `tv_link_by_code`. Header line 1 names the file's own version.

- [ ] **Step 1: Write the failing tests**
  - `every kind still resolves by code after the migration` — court, wall, quick match and slideshow links each resolve; checked count is 4 (Review Focus 1).
  - `a competition has one live slideshow link` — second create returns the same code with `minted: false`; after revoke a new code.
  - `a slideshow link takes no court and no scoring QR` — create with `courtId` is 422; `setScoringQr(on)` is 422; a direct SQL insert with `scoring_qr = true` is rejected by the check.
  - `no ticks means all: a new link stores null`; `a list covering every division is stored as null, and a division added afterwards is included`; `an explicit list stays explicit when a division is added`.
  - `refuses an empty list, a division of another competition, an archived division, and ticks on a court link` — each 422, row unchanged; another organisation's link is 404.
  - `regenerate carries the ticks to the new code`.
  - Route: `PATCH {division_ids}` answers 200 and `GET` reads it back; a body with both keys is 422.
- [ ] **Step 2: Run, expect FAIL** (kind check violation, missing export).
- [ ] **Step 3: Implement.** `ensureTvLink`: lock slot `slideshow:{competitionId}`; its "live link" lookup must filter by `kind`, not assume `wall`. `setScoringQr` refuses `wall` and `slideshow`. `readTvAnswer` and `tvPage` answer **unavailable** for a slideshow link until Task 7 (never fall through to the court reader).
- [ ] **Step 4: Run, expect PASS.** Mutate: drop the other-competition check; the test must fail.
- [ ] **Step 5: Commit** `feat(tv): slideshow screen link with division ticks`.

---

### Task 2: What each division has to show

**Files:**
- Modify: `apps/web/src/server/slideshow-data.ts`; parameter types only in `server/usecases/{fixtures.ts, entrants.ts, teams.ts, stages/stage-graph.ts, stages/completion.ts}`; `lib/__tests__/status-set-ledger.ts` (anchors on the results filter)
- Create: `apps/web/src/server/tv/channel/deck.ts`, `server/tv/channel/crown.ts`
- Test: `server/__tests__/slideshow-deck-db.test.ts` (new), `server/tv/__tests__/channel-crown.test.ts` (new); update `public-slides.test.ts` and `slideshow-*.test.ts` only where order or row counts change, with explicit finish times in their fixtures

**Interfaces — Produces:**

```ts
export type BoardScope = Pick<AuthCtx, "orgId">; // the five read usecases and orgBoardChrome take this
export const RESULT_ROWS = 5;
export const UP_NEXT_ROWS = 6;
// Slide: every member gains `key: string` (stable: "table:{stageId}:{poolId|-}:{page}", "bracket:{stageId}", "results", "upnext", "live:{page}")
//        fixtures slides gain `scene: "results" | "upnext" | "live"`; standings slides gain `cut?: number` (rows above the line on THIS page)
// FixtureSlideItem gains `at?: string` (ISO, scheduled) and `court?: string`
export interface DivisionSlideOptions {
  locale?: Locale;        // absent = today's organiser words
  roundNames?: boolean;
  upNextOnly?: (f: { id: string; scheduled_at: string | null }) => boolean;
}
export function buildDivisionSlides(scope: BoardScope, divisionId: string, divisionName: string, opts?: DivisionSlideOptions): Promise<Slide[]>;
export type DivisionCrown = { kind: "champion"; name: string } | { kind: "joint"; names: [string, string] };
export interface DivisionDeck {
  divisionId: string; divisionName: string; sportKey: string; timeZone: string;
  started: boolean; firstStartsAt: string | null; slides: Slide[]; crown: DivisionCrown | null;
}
export function organiserDeck(scope: BoardScope, division: { id: string; name: string; sport_key: string; status: string }, opts: DivisionSlideOptions & { timeZone: string }): Promise<DivisionDeck>;
export function publicDeck(data: PublicDivisionData, opts: { locale: Locale; finishedAt: ReadonlyMap<string, Date> }): Promise<DivisionDeck>;
export function finishTimesOf(fixtureIds: readonly string[]): Promise<Map<string, Date>>;
```

(`PublicDivisionData` is the non-null result of `getPublicDivision`.)

- [ ] **Step 1: Write the failing tests** (expected values from the stored rows and the engine's own declarations)
  - `a division with no stages has no slides, no crown and has not started`.
  - `results are newest first by finish time, at most 5` — finish times set opposite to round order.
  - `up next is earliest scheduled first, untimed last, at most 6, each with its time and court`.
  - `voiding a result takes it out of results and puts the match back in up next` — run for a set sport and a goal sport.
  - `the table's cut is the public table's cut` — groups-to-knockout: `cut` equals `divisionQualification(...).table.cutIndex` mapped to the page; 9+ row group: the line is on one page only; a league with no later stage has none.
  - `crown: a decided final names the champion; joint winners name both; vacant, groups-only and unfinished have none; voiding the final removes it`.
  - `a locale option writes every builder word in that language` — `es`: scan the whole deck JSON for the English scene, status and header words; count scanned strings > 0.
  - `works with an org id alone on a private competition`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Selection and ordering only change in the two builders; row cells, tags and names keep their current functions. `organiserDeck` reads qualification columns with `stage_qualification_meta` inside the tenant transaction. No ranking, points or title logic of its own.
- [ ] **Step 4: Run, expect PASS**, with every existing `server/__tests__/slideshow-*`, `public-slides`, `pool-before-results`, `double-walkover-hosts-db`, `bracket-panel-tiles` suite and the source scanners (`bye-render-sites-read-unseated-loser`, `pool-label-named`, `table-rules-single-resolver`, status-set ledger). Mutate the finish-time sort.
- [ ] **Step 5: Commit** `feat(tv): per-division channel data with champion and cut`.

---

### Task 3: One channel read for the three kinds of address

**Files:**
- Create: `apps/web/src/server/tv/channel/view.ts`
- Modify: `apps/web/src/server/tv/court-view.ts` (two exports; court and wall behaviour unchanged)
- Test: `server/tv/__tests__/channel-view.test.ts` (new, DB), `court-view*.test.ts` stay green

**Interfaces — Consumes:** Task 1 `slideshowDivisionIds`; Task 2 `organiserDeck`, `publicDeck`, `finishTimesOf`.
**Produces:**

```ts
// court-view.ts
export interface ChannelLive { match: CourtMatch; sportKey: string; courtName: string; divisionName: string }
export function liveCourtMatches(input: { orgId: string; competitionId: string; divisionIds: readonly string[]; fixtureIds?: ReadonlySet<string> }, now: Date): Promise<ChannelLive[]>; // by kick-off, then scheduled time, then id; clock included
export interface TvToday { isToday(divisionId: string, at: Date | null): boolean; dayKey(divisionId: string): string; timeZone(divisionId: string): string; rollsAt(divisionIds: readonly string[]): string | null }
export function tvTodayOf(competitionId: string, orgTz: string | null, now: Date): Promise<TvToday>;
// channel/view.ts
export interface ChannelData {
  state: "on_air" | "unavailable";
  locale: Locale; competitionId: string; competitionName: string;
  crestUrl: string | null; themeStyle: Record<string, string> | null; sponsors: ResolvedSponsor[];
  divisions: DivisionDeck[]; live: ChannelLive[];
  generatedAt: string; nextRefreshAt: string | null;
}
export function signedInChannel(auth: AuthCtx, target: { competitionId: string; divisionId?: string }, now?: Date): Promise<ChannelData>;
export function publicChannel(target: { orgSlug: string; competitionSlug: string; divisionSlug?: string }, now?: Date): Promise<ChannelData | null>;
export function tvChannel(link: TvLink, opts: { locale: Locale }, now?: Date): Promise<ChannelData>;
```

Caching: signed-in and TV decks go through `unstable_cache` keyed `["tv-channel-deck-v1", divisionId, source, locale, dayKey]`, tagged `divisionTag(divisionId)` (`server/public-site/cache-tags.ts`, already expired by every write), `revalidate: 30`. Live matches, link, ticks, chrome and sponsors are **never** cached. Public decks come from the already cached public read.

- [ ] **Step 1: Write the failing tests**
  - `nothing ticked has started: divisions are present, none started, live empty` and `every ticked division deleted or archived gives an on-air channel with no divisions` (empty cases).
  - `the TV link shows ticked divisions only, never one in setup or archived; unticking removes its scenes and its live match on the next read`.
  - `the TV link's up next is today's in the venue zone` — a match at 23:30 and one at 00:30 venue time, read on both sides of midnight; `nextRefreshAt` is that midnight.
  - `the deck cache key changes with the venue day and carries the division tag` — spy on `unstable_cache`; count calls > 0 (Review Focus 2). `a second read builds no deck again; after the tag is expired it does`.
  - `live matches of all ticked divisions are one list in start order, football carries a clock, chess carries neither clock nor elapsed`.
  - `no unmasked name on the TV link` — youth division and an opted-out player: scan the whole JSON for their surnames; count strings scanned > 0 (Review Focus 3).
  - `public: a private competition answers null; the live list holds only fixtures the public read returned; sponsors empty`.
  - `public and signed-in share the order` — divisions by `created_at, id`; a division address answers that division alone.
  - `a twelve-division channel answer is under 300 KB`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `view.ts` must not import `view-endpoint` or `server/tv/scoring-qr`. Write the cost note in its header: a warm read is a fixed handful of queries plus the live matches; a cold deck is per division. `getStandings` writes a missing table snapshot; through a TV code that is the same lazy write the board makes today, and only for a ticked, published division.
- [ ] **Step 4: Run, expect PASS.** Mutate: remove `dayKey` from the key.
- [ ] **Step 5: Commit** `feat(tv): channel read for signed-in, public and TV link`.

---

### Task 4: The frame, the rotation and the five plain scenes

Load `frontend-design:frontend-design`. Mock sections 1, 2, 3, 5, 8 and 10 are layout only; colour from the sport palette; type is Archivo (condensed black numerals, width 80 titles and plates, normal width for list names); smallest text 1.5cqw.

**Design work in this task:** the frame (crest and name bug, rail with the current segment filling and its seconds, clock, sponsor strip, division named); table with no boxes or stripes and a **heavy court line** at the cut, lighter rows below; up next with time and court number as the two big numerals; results headline plus four; holding; champion (one and two names). Tie-break columns appear only from a 1536 px stage (`@container (min-width: 96rem)`, the owner's existing rule); a level table marks no leader.

**Files:**
- Create under `apps/web/src/components/tv/channel/`: `types.ts`, `playlist.ts`, `frame.tsx`, `table-scene.tsx`, `up-next-scene.tsx`, `results-scene.tsx`, `holding-scene.tsx`, `champion-scene.tsx`, `channel.css`
- Modify: `server/slideshow-labels.ts` (add `channelWords`), `dictionaries/*/ui.json`, `lib/i18n-keys.ts`, `components/v2/slideshow-score.tsx` (face-width factor as a prop, default unchanged), `components/tv/designs/__tests__/import-boundary.test.ts` (second root). `channel.css` is imported by `channel-screen.tsx` in Task 6
- Test: `components/tv/channel/__tests__/{playlist.test.ts, scenes.test.tsx, words.test.ts}`

**Interfaces — Produces:**

```ts
export const SCENE_MS = 9_000;
export const LIVE_MS = 10_000;
export type SceneKind = "champion" | "table" | "upnext" | "bracket" | "results" | "live" | "holding";
export interface Turn { kind: SceneKind; key: string; order: readonly [division: number, scene: number, part: number]; divisionId: string | null; ms: number }
export interface Playlist { main: Turn[]; live: Turn[] }
export function playlistOf(data: ChannelData): Playlist;
export interface Cursor { main: Turn["order"] | null; live: string | null; showing: "main" | "live" }
export function step(cursor: Cursor, list: Playlist, by: 1 | -1): { cursor: Cursor; turn: Turn };
export interface RailItem { kind: SceneKind; current: boolean; count: { index: number; of: number } | null }
export function railOf(turn: Turn, list: Playlist): RailItem[];
export type ChannelWords = SlideshowLabels & {
  scene: Record<"table" | "upnext" | "bracket" | "results" | "live", string>;
  liveOf: string; champion: string; jointWinners: string; startsAt: string; tbc: string; cut: string;
};
export function channelWords(locale: Locale): ChannelWords;
// components: ChannelFrame({data, turn, rail, words, clock, health, reducedMotion, children}), TableScene({slide, words}),
// UpNextScene({slide, words, locale, timeZone}), ResultsScene({slide, words}), HoldingScene({competitionName, startsAt, words, locale, timeZone}),
// ChampionScene({crown, divisionName, words})
```

- [ ] **Step 1: Write the failing tests**
  - `empty: no ticked division started and nothing live is one holding turn with no rail`; `a started channel with nothing to show is also the holding turn, never an empty playlist`.
  - `rail order is Table, Up next, Bracket, Results; a scene with nothing is not on it`.
  - `divisions in order, scene by scene`; `a finished division leads with its champion and keeps table, bracket and results`.
  - `live comes every other turn, one match per turn in start order, rail reads 2 of 3`; `9000 ms a scene, 10000 ms a live match`.
  - Sequence (Review Focus 4): `the scene on screen disappears: the next step is the one after it in order, not the first`; `a scene added before it does not move the screen`; `the last live match ends mid-turn: the next turn is the main one`; `a match goes live: it is the very next turn`; `stepping back reverses stepping forward` — run over a generated playlist, count steps > 0.
  - Scenes (`renderToStaticMarkup`): table draws every column the slide carries (result columns, ratio, tie-breaks), the cut line after row `cut`, `slide-page` on page 2; up next shows `words.tbc` where `at` is absent; results shows 1 headline and at most 4 beside; set columns use `slide-set`.
  - Sweep: every sport key in the registry × table, up next, results renders with no empty score cell and no `tv-qr`; count printed, > 0.
  - Words: each new key exists in 4 locales and es/fr/nl differ from en where the word is not shared.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the signatures above. "TBC" must stay true to `desk.needsYou.unscheduled.sub`.
- [ ] **Step 4: Run, expect PASS.** Screenshot the scenes from static markup at 1920x1080 for the reviewer (scratch folder, not the repo). Mutate: make `step` index-based; the vanish test must fail.
- [ ] **Step 5: Commit** `feat(tv): channel frame, rotation and scenes`.

---

### Task 5: The bracket and live scenes

Load `frontend-design:frontend-design` (mock sections 4 and 6).

**Design work:** court lines as connectors, winners heavy, losers dimmed, live match outlined in the signal colour; a pair wraps to two lines before it shrinks; the live scene is the sport's court board inside a 16:9 box under the frame, with the board's own brand mark and sponsor strip off (the frame has them).

**Files:**
- Create: `components/tv/channel/{bracket-turns.ts, bracket-scene.tsx, live-scene.tsx}`
- Modify: `components/tv/channel/playlist.ts` (a bracket slide expands into its turns), `channel.css`
- Move the geometry from `components/v2/slideshow.tsx` (`BracketSlide`, `BracketNode`, `LadderSlide`, `DoubleElimSlide`, `PagePlayoffSlide`); the old file stays untouched until Task 8
- Test: `components/tv/channel/__tests__/{bracket-turns.test.ts, bracket-scene.test.tsx, live-scene.test.tsx}`

**Interfaces — Produces:**

```ts
export const BRACKET_NAME_FLOOR_PX = 16; // rendered, at 1920x1080
export type BracketSlide = Extract<Slide, { kind: "bracket" }>;
export interface BracketTurn { key: string; lane: "all" | "winners" | "losers"; stageKind: NonNullable<BracketSlide["stageKind"]>; fixtures: BracketSlideFixture[] }
export function bracketTurns(slide: BracketSlide): BracketTurn[];
// BracketScene({turn, words}); LiveScene({live, tvLabels, locale, matchClock, health, reducedMotion})
```

Rules: double elimination splits into winners (with grand final and reset) and losers when one tree would put names under the floor; a knockout deeper than the floor allows splits into earlier rounds, then the last rounds. A turn has at most 4 columns a side and 8 matches in its first column. Use the engine's own layouts (`@seazn/engine/scheduling/bracket-layout`).

- [ ] **Step 1: Write the failing tests**
  - `an unlaid or empty bracket has no turn`.
  - `every match of the slide is on at least one turn` — sweep knockout sizes 2-64, double elimination 4-32, stepladder, page playoff; count matches checked > 0.
  - `no turn exceeds the column and row limits`; `a four-team knockout is one turn`; `a sixteen-pair double elimination is winners then losers`.
  - Reset: `"if needed" is a dashed tile with the word and no names; once not needed the tile, caption and column are gone` (carries `slideshow-reset.test.tsx`).
  - `a void line keeps its place; a double walkover shows its tag, not 0 and 0`; `an unknown side names its feeder, else the TBD word` (O2).
  - Live sweep: every sport key renders its board from a live match with **no** `tv-qr` and no sponsor strip; chess shows no time; football shows the clock reading it is handed; `matchClock: null` and `elapsed: null` draw no time (the public case, O1). Count printed.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `LiveScene` builds a `TvFrame` with `qr: { scoring: null }`, no `sponsor`, and draws `designFor(sportKey).Board`.
- [ ] **Step 4: Run, expect PASS** with the court design suites. Mutate the lane split.
- [ ] **Step 5: Commit** `feat(tv): channel bracket and live scenes`.

---

### Task 6: The channel screen: timing, refresh, health, full screen

**Files:**
- Create: `components/tv/channel/{channel-screen.tsx, use-rotation.ts, use-page-feed.ts, channel-clock.ts}`
- Modify: `components/tv/core/use-tv-live.ts`, `channel.css` (net line)
- Test: `components/tv/channel/__tests__/{use-rotation.test.tsx, use-page-feed.test.tsx, channel-screen.test.tsx}`, `components/tv/core/__tests__` (the two new options)

**Interfaces — Produces:**

```ts
// useTvLive options gain:  safetyMs?: number  (a read while push is healthy);  minGapMs?: number  (reads never start closer)
export const PUBLIC_REFRESH_MS = 45_000;
export const SAFETY_READ_MS = 60_000;
export const MIN_READ_GAP_MS = 2_000;
export type ChannelFeed =
  | { kind: "tv"; code: string; realtime: boolean; serverTime: string }
  | { kind: "page"; realtime: boolean; liveMs: number; idleMs: number; safetyMs: number };
export function usePageFeed(feed: Extract<ChannelFeed, { kind: "page" }>, data: ChannelData, refresh: () => void): TvHealth;
export function ChannelScreen(props: { data: ChannelData; feed: ChannelFeed; words: ChannelWords; tvLabels: TvLabels; clockLocale: string; chrome: KioskWords; backHref: string | null; matchTime: boolean }): ReactElement;
export function clockText(now: Date, clockLocale: string, timeZone?: string): string; // moved from the old board
```

Move, do not rewrite: the realtime division door and private topics, retries and token refresh from `slideshow.tsx` into `use-page-feed.ts`; keep awake and Full screen via `components/kiosk`; Left/Right step turns, Escape goes back except in full screen; the phone card wraps `page` feeds only. Health reuses `healthThresholds`: for a page feed, age since `generatedAt` last changed. `ChannelScreen` puts `tvFace.variable` on its root so all addresses get Archivo.

- [ ] **Step 1: Write the failing tests**
  - Port every case of `slideshow-realtime.test.tsx` (18) to `use-page-feed`; the cadence case becomes `5 s while live, 10 s idle, 60 s with push` and `public stays 45 s`.
  - `a refresh with the same divisions neither rejoins nor re-asks the door` (ported).
  - `health goes stale then offline when no new answer arrives, and back to live on one`.
  - `useTvLive: safetyMs reads while joined; ten nudges inside 2 s make at most two reads; without the options a joined screen never polls` (the court contract).
  - Rotation (fake timers): `turn changes at 9 s, a live one at 10 s`; `new data mid-turn keeps the turn and its remaining time`; `a hidden tab does not queue turns`.
  - Screen: kiosk chrome and keys (port `slideshow-kiosk`, `slideshow-keys-after-refresh`, `slideshow-clock`); `reduced motion draws no net line`; `no QR in any turn` (count turns > 0).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `matchTime: false` passes no clock facts and no elapsed to the live scene.
- [ ] **Step 4: Run, expect PASS**, plus the existing `use-tv-live`, court and wall hook suites. Mutate `minGapMs`.
- [ ] **Step 5: Commit** `feat(tv): channel screen shell`.

---

### Task 7: Open it from a TV link

Load `frontend-design:frontend-design` for the Screens card (house theme, same card as court and wall; this page is not `/admin`, so 320, 768 and 1280).

**Files:**
- Modify: `server/tv/view-endpoint.ts`, `tv-page.ts`, `app/api/tv/[code]/view/route.ts`, `app/tv/[code]/page.tsx`, `components/tv/core/tv-transport.ts`, `components/tv/channel/channel-screen.tsx`, `components/tv/organiser/show-on-tv-panel.tsx`, `app/o/[orgSlug]/c/[compSlug]/screens/page.tsx`, `dictionaries/*` (`tvScreens.slideshow.*`), `scripts/smoke/main.ts`
- Create: `scripts/smoke/suites/tvSlideshow.ts`, `apps/web/e2e/tv/slideshow.spec.ts`
- Test: `tv-page.test.ts`, the view route tests, panel tests

**Interfaces — Consumes:** `tvChannel`, `ChannelScreen`, `setSlideshowDivisions` via PATCH.
**Produces:** `TvViewAnswer.view` also allows `ChannelData` (the neutral view carries its unavailable fields); `readTvAnswer(code, now?, opts?: { lang?: string })`; `TvPage` gains `{ kind: "slideshow"; data: ChannelData; serverTime: string; realtime: boolean; locale: Locale }`. One function resolves the locale for page and poll. Limits unchanged (600 a minute per address, 120 per code: four push screens fit at the 2 s gap).

Panel: a third card, "Slideshow": create, copy, open, regenerate, revoke, one checkbox per division (all ticked by default; the last one cannot be unticked), the O4 sentence, and **no** scoring switch and no scoring QR.

- [ ] **Step 1: Write the failing tests**
  - `a slideshow code answers the channel with scoring null`; `revoked, regenerated and archived answer the same neutral view as unknown`.
  - `the poll answers in the page's language` — page and view with `?lang=es` on an English org give the same words (Review Focus 3).
  - Panel: `all ticked sends division_ids null; unticking one sends the rest`; `no scoring switch on the slideshow card`.
  - Contract: `the view route's real JSON, handed to ChannelScreen, renders every turn of its playlist` — a seeded badminton and football competition through the real route, no hand-built data; turns rendered printed and > 0.
  - e2e `tv/slideshow.spec.ts` at 1920x1080 (badminton and football in one competition), driven by real producers (Screens page, scoring pad or API):
    - `holding until a division starts`;
    - `table, up next and results rotate; a live match comes every other turn`;
    - `a point shows on the live scene; deciding it makes it the results headline; voiding takes it out` (proves the cache is dropped);
    - `unticking a division removes it without a reload`; `revoke shows Link replaced`;
    - `at 1920x1080 nothing leaves the frame and no name is cut` — double elimination of 8 with 43-character pair names and a set-sport score; every bracket name renders at 16 px or more; names measured printed and > 0 (Review Focus 5);
    - `no QR on any turn`; `reduced motion draws no net`.
  - Smoke: create link, view answers on air with a division, PATCH ticks, revoke answers unavailable.
- [ ] **Step 2: Run unit tests, expect FAIL.**
- [ ] **Step 3: Implement.** The TV page feed uses `useTvLive` with `safetyMs`, `minGapMs`, a divisions target of the channel's division ids and `liveOf = data.live.length > 0`; the read keeps `?lang=`; a link that stops opening draws the court screens' "Link replaced" screen.
- [ ] **Step 4: Run, expect PASS**; orchestrator runs the new spec in CI; screenshots of the card at 320, 768, 1280.
- [ ] **Step 5: Commit** `feat(tv): slideshow at /tv/{code} with division ticks`.

---

### Task 8: Swap the four old addresses and delete the old board

**Files:**
- Modify: `app/slideshow/competitions/[id]/page.tsx`, `app/slideshow/divisions/[id]/page.tsx`, `app/(public)/live/(kiosk)/[orgSlug]/[competitionSlug]/present/page.tsx`, `.../[divisionSlug]/present/page.tsx`
- Delete: `components/v2/slideshow.tsx`, `components/v2/slideshow-rotation.ts`, the ten `components/v2/__tests__/slideshow-*` suites
- Create: `lib/bracket-slide-kinds.ts` (`BRACKET_SLIDE_KINDS`, `bracketSlideLaysOut`, moved)
- Modify: `server/slideshow-data.ts` (remove the live fixtures slide, `SLIDE_ROWS`, scene `"live"`), `components/tv/__tests__/scoring-qr-isolation.test.ts`, unit suites in Appendix A

Pages: signed-in uses `signedInChannel`, English words, `matchTime: true`, `backHref` = the competition; feed `{kind:"page", realtime: hasFeature(...), liveMs: 5000, idleMs: 10000, safetyMs: 60000}`. Present uses `publicChannel`, organisation language, `matchTime: false`, no sponsors, feed 45 s; keep the rename redirect, not-found gate and `revalidate = 30` exactly.

Isolation guard, re-cut:
1. Overlay surfaces keep the full ban.
2. Slideshow and kiosk surfaces may import `components/tv/channel/**`, `components/tv/core/tv-face` and `components/tv/core/tv-labels`, nothing else of the TV tree, never `server/tv/scoring-qr`.
3. New: the transitive **value** imports of `components/tv/channel/**` and `server/tv/channel/**` reach neither `server/tv/scoring-qr` nor `components/tv/core/tv-screen`; files walked printed, > 0. (Type imports are erased and several TV modules take a type from `view-endpoint`, so they are not followed.)
4. The "every scene, no `tv-qr`" sweeps of Tasks 4-6 are named in its header.

- [ ] **Step 1: Write the claim ledger** in the task report: each of the 132 tests in the ten deleted suites, with its new test name, or why the claim no longer exists (only: the 45 s signed-in cadence, below-`lg` geometry the TV stage does not have, the old 16-row live pages). Any other loss is a failure of the task.
- [ ] **Step 2: Port the remaining claims** (labels per locale on both public pages, phone card links, round names, walkover and credited tags, standings pages, one-line headers in every locale, scoreboard alignment) into `components/tv/channel/__tests__/`; run, expect FAIL where the pages still draw the old board.
- [ ] **Step 3: Swap the pages, delete, re-cut the guard.** One commit for the swap and delete.
- [ ] **Step 4: Run, expect PASS** for every unit file in Appendix A and everything under `components/tv`, `server/tv`, `app/slideshow`, `app/(public)/live`. `rtk grep -a -rn "v2/slideshow\"\|slideshow-rotation" apps/web/src` finds nothing. Mutate guard rule 3 with a temporary import.
- [ ] **Step 5: Commit** `feat(tv): channel replaces the slideshow at all four addresses`.

---

### Task 9: Browser and smoke tests, help pages, sign-off

Follow `.claude/skills/docs-follow-product/SKILL.md`.

**Files:** every e2e and smoke row of Appendix A; `apps/web/content/help/sharing/{slideshow, presentation-mode, court-screens, visibility, sponsors, languages, dashboard}.md`, `help/getting-started/share-your-dashboard.md`, `config/tips.ts` (`slideshow.url`), `public/help/sharing/{slideshow,present-board}.webp` (recaptured)

Help must say: one channel at all addresses; the scenes and timings; the TV link and ticks; anyone with that link sees tables, brackets and results even of a private competition (visibility page); refresh speeds; sponsors per address; language per address. Checked and expected unchanged: `billing/{plans,event-pass}.md`, pricing keys naming the slideshow, `sponsors.*` strings, `blog/double-walkover.md` (the tag is still drawn). Check marketing screenshots for the old board (section E of the skill); new selling lines are the owner's call.

- [ ] **Step 1: Move the specs** per Appendix A. Assertions keep their claim; only selectors, navigation to the right scene (arrow keys) and "start the division" setup change. Replace `.animate-slide-in` with `[data-testid="channel-scene"]`.
- [ ] **Step 2: Move the smoke assertions**; the theme token check (`--ps-accent`) stays.
- [ ] **Step 3: Update help, tips and screenshots**; run the help content tests that cover those files.
- [ ] **Step 4: Orchestrator CI run** of the changed specs; fix until green; then the one full e2e run.
- [ ] **Step 5: Owner sign-off page** on the local server (`:8765`): every scene, two sports, 1920x1080, signed-in, public and TV link, plus the Screens card at 320, 768, 1280. Confirm the images exist and differ. Verdict per screen. No images in the repo beyond the two help screenshots.
- [ ] **Step 6: Commit** `test(tv): move slideshow specs to the channel; docs(help): TV channel`. PR body lists "Found, not fixed" and why blog and marketing are unaffected.

---

## Appendix A: tests that drive the old board, and who moves them

E2E (paths under `apps/web/e2e/`):

| Spec | What it drives | Task 9 action |
|---|---|---|
| `division-realtime-door.spec.ts` | reads `SLIDESHOW_POLL_MS` from the old source; refused door still refreshes | read the new cadence constants; same claim |
| `journey-community.spec.ts` | division slideshow renders | channel frame renders |
| `journey-pro.spec.ts` | standings slide renders | step to the table scene |
| `kiosk-phone-card.spec.ts` (renamed `kiosk-board.spec.ts`, 2026-12-13) | phone card, board at 1280, full screen button, cookie banner, 404, renames | phone-card tests deleted with the card; the board is asserted on `tvc-screen`/`tvc-frame`/`tvc-clock`; button place re-asserted in the new frame |
| `slideshow-pts-ratio.spec.ts` | Pts ratio column and its negative | step to the table scene |
| `w3-swiss-t9.spec.ts` | Swiss tie-break columns | at a 1536 px or wider stage |
| `w3-swiss-app-b.spec.ts` | Present prints the Buchholz headers | step to the table scene |
| `w4-knockout-app-a-public.spec.ts` | bracket slide and overflow at 1280/768/320 | `channel-scene`; overflow at 1920; the 768/320 parts are dropped (no phone tests for the board) |
| `walkover-public.spec.ts` | double walkover on the board | same ids, arrow keys |
| `w6-double-elim-app-b.spec.ts` | reset "if needed" / not needed / owed | step through both lane turns |
| `mobile/w6-double-elim.spec.ts` | measures the reset tile at phone widths via "Show the board anyway" | owner rule: no phone tests for the TV. Drop the measurement (no phone or 720p tests for the TV/kiosk board); say so in the PR |

Link-only, run unchanged: `mobile/organiser-console`, `mobile/screens-panel`, `tv/organiser-panel` (court and wall cards must still pass with the third card), `walkthrough/{competition-desk-organiser, live-public-path, spectator-hub}`. Comment-only: `mobile/slot-labels`, `quick-match/tv`, `scorepad-a11y-kit.ts`, `v6-sports`.

Smoke (`scripts/smoke/suites/`, Task 9): `jul3.ts` (theme on the pro board), `v1.ts` (community board), `passGrants.ts` (pass vs plain), `v13.ts` (competition present), `w3SwissB.ts` (two tie-break columns in the payload), `w4KnockoutA-public-checks.ts` (pool order in the payload).

Unit (under `apps/web/src/`):

| Files | Task |
|---|---|
| `server/__tests__/{public-slides, slideshow-*}`, `pool-before-results`, `double-walkover-hosts-db`, `bracket-panel-tiles`, `double-elim-place-surfaces`, `bracket-legacy-bye-organiser-surfaces`, `lib/__tests__/status-set-ledger.ts` and the source scanners | 2 (and 8 for the removed live slide) |
| `components/v2/__tests__/slideshow-{realtime, kiosk, clock, keys-after-refresh}` | ported in 6, deleted in 8 |
| `slideshow-{reset, rotation}` | ported in 5 and 4, deleted in 8 |
| `slideshow-{labels, scoreboard, standings-pages, tv-rows}` | 8 |
| `server/public-site/__tests__/{if-needed-reset-readers-db, w6-void-line-public-readers-db}` (render `<Slideshow>`) | 8 |
| `app/slideshow/__tests__/pass-scope-realtime`, `(kiosk)/[orgSlug]/__tests__/{layout, present-rename}`, `app/(public)/live/__tests__/{english-sweep, route-inventory}`, `components/__tests__/cookie-consent-kiosk-segment` | 8 |
| `components/v2/__tests__/fit-to-width`, `lib/__tests__/{slide-score, slide-tiebreak-columns*, kiosk-dev-indicator-guard-contract}`, `server/__tests__/entitlements-v18-theme` | unchanged, run in 8 |

## Spec coverage

Frame, scenes and skip rules: Tasks 2, 4, 5. Live rhythm, holding, champion, several divisions: 3, 4. Link, ticks, Screens page: 1, 7. Four addresses, full screen, keep awake: 6, 8. Access and privacy: 3, 7, 8. Sponsors and brand: 3, 4. Refresh, offline, no jumping: 4, 6. Section 9 items: tests (Appendix A), double elimination legibility (5, 7), migration and ticks (1), request cost and limits (3, 7), help (9). Section 10 tests: each task, e2e and smoke in 7 and 9.
