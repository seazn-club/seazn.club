# Chess: Online or Over the Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organiser picks online or over-the-board chess in step 1 of the division builder, and every chess division then says which it is.

**Architecture:** The stored setting stays `divisions.config.onlinePlay`. One server function turns a division into a `PlayMode`, one component draws the tag, and each surface passes the mode through. The builder draws two radios that share the sport `boardgame` and differ in the existing `onlinePlay` state.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` first), React, TypeScript, Tailwind, Zod, Vitest (node environment), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-chess-online-or-over-the-board-design.md`

## Global Constraints

- Worktree `/Users/ashokhein/github/seazn.club-worktrees/chess-v3`, branch `feat/chess-v3`. `cd` there in every command.
- The type is locked once a division is created (owner, 2026-12-21).
- No migration, no new sport key, no change to pairing, standings, results, credits, pricing or Lichess play.
- Only chess (`boardgame`) gets a tag. Unknown mode means no tag, never "Over the board".
- Words, English: `Online`, `Over the board`, `Players meet at a venue`, `Seazn board, Lichess account needed`. Every new key goes in all four dictionaries (en, es, fr, nl), then regenerate the keys.
- The mockup is layout only. Use the house theme; load the frontend-design skill for UI tasks.
- Read `docs/superpowers/RULES.md` and `apps/web/src/server/MODULARIZATION.md` before server edits.
- Run only the tests for changed files, from `apps/web`: `rtk proxy npx vitest run <paths> --reporter=json --outputFile=<scratch file>`, and report `numPassedTests`/`numTotalTests`. No full suite, no bare build; servers and DB tests go through `seazn-env`.
- New work gets happy-path tests plus the wrong-tag cases below (owner, 2026-12-14). No tests that assert removed code is absent.
- Commit trailer: `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. An online division with no registration panel: public cards say Online (Task 2).
2. An online division whose club is no longer offered Online Chess: registration `online_play` is false, the tag still says Online (Task 2).
3. A cached hub document without the new field: no tag, page renders (Task 2).
4. League picked, then the Online tile: the format moves to one that can run online, with no dead end at step 3 (Task 4).
5. A long division name on a 320px match card: name, tag and time stay readable, no horizontal scroll (Task 6).

## Files

| File (under `apps/web/src` unless noted) | Responsibility |
|---|---|
| Create `lib/play-mode.ts` | client-safe `PlayMode` type |
| Create `server/external-play/play-mode.ts` | the one reader of a division's mode |
| Create `components/play-mode-tag.tsx` | the tag |
| `server/public-site/competition-hub{-schema,}.ts` | mode on each hub match |
| `server/usecases/registrations/settings.ts`, `server/api-v1/schemas/registration.ts` | mode on each registration division |
| `components/v2/desk/division-ledger.tsx`, competition and division `page.tsx`, `components/public-site/matches-hub/match-card.tsx`, `components/public-site/register/division-card.tsx` | draw the tag |
| `components/v2/division-builder.tsx`, `components/v2/rules/division-rules-strip.tsx` | tiles; no dropdown |
| `server/usecases/divisions/patch.ts` | refuses a type change |

---

### Task 1: Mode reader and tag

**Files:** Create the three files above; modify the four `dictionaries/<locale>/ui.json` and `public.json`. Test: `server/external-play/__tests__/play-mode.test.ts`, `components/__tests__/play-mode-tag.test.tsx`.

**Interfaces — Produces:**
- `type PlayMode = "online" | "over_the_board"`
- `playModeOf(d: { sport_key: string; config: unknown }): PlayMode | null`
- `PlayModeTag(props: { mode: PlayMode; label: string; id?: string; compact?: boolean })`: a span with `data-testid="play-mode-tag"` and `data-mode={mode}`, an `aria-hidden` icon (screen or map pin) and the label. `compact` makes the words `max-md:sr-only`.
- Keys `playMode.online` and `playMode.overTheBoard` in both `ui.json` and `public.json`.

- [ ] **Step 1: Write the failing tests**

```ts
expect(playModeOf({ sport_key: "boardgame", config: { onlinePlay: "lichess" } })).toBe("online");
expect(playModeOf({ sport_key: "boardgame", config: {} })).toBe("over_the_board");
expect(playModeOf({ sport_key: "boardgame", config: null })).toBeNull(); // not loaded, so unknown
expect(playModeOf({ sport_key: "football", config: { onlinePlay: "lichess" } })).toBeNull();
```

Tag test: render each mode with `renderToStaticMarkup`; the label text and `data-mode` are present, and `compact` still contains the label.

- [ ] **Step 2: Run both files; expect failure on the missing modules.**
- [ ] **Step 3: Implement.** `playModeOf` uses `supportsOnlinePlay` and `divisionPlaysOnline` from `server/external-play/online-play.ts`; do not re-read the config by hand. Add the keys and run the repo's key generator (`i18n:gen-keys`).
- [ ] **Step 4: Run both files and the dictionary parity test; expect all to pass.**
- [ ] **Step 5: Commit** `feat(chess): play mode reader and tag`.

### Task 2: Public data carries the mode

**Files:** Modify the hub schema and builder, registration settings and schema, and the generated OpenAPI files. Test: `server/public-site/__tests__/competition-hub-schema.test.ts`, `competition-hub-db.test.ts`, and `server/usecases/__tests__/registration-public-info.test.ts`.

**Interfaces — Consumes:** `playModeOf`, `PlayMode`. **Produces:** `HubMatch.playMode?: PlayMode` (optional, absent for other sports) and registration division `play_mode: PlayMode | null`.

- [ ] **Step 1: Write the failing tests**
  - Schema: a match without `playMode` parses and yields `undefined`; an unknown value is refused.
  - Hub DB: a chess division with `onlinePlay: "lichess"` and **no registration settings** gives matches with `playMode === "online"`; one without it gives `"over_the_board"`; a football match has no `playMode` key.
  - Registration: a stored online division with Online Chess **not offered** gives `online_play === false` and `play_mode === "online"`.
- [ ] **Step 2: Run them; expect failures on the missing fields.**
- [ ] **Step 3: Implement.** Set the field at every place the hub builds a `HubMatch` (search `divisionName: d.name`), from the division's `sport_key` and `config`. Do not derive it from `onlineCameraPolicy`. If the hub cache key carries a schema version, follow its rule for an optional field.
- [ ] **Step 4: Regenerate OpenAPI (`openapi:gen`), run the tests again; expect pass and no further drift on a second generation.**
- [ ] **Step 5: Commit** `feat(chess): public hub and registration carry the play mode`.

### Task 3: Organiser surfaces

**Files:** Modify `components/v2/desk/division-ledger.tsx`, `app/o/[orgSlug]/c/[compSlug]/page.tsx`, `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx`. Test: create `components/v2/desk/__tests__/division-ledger-play-mode.test.tsx`.

**Interfaces — Consumes:** Task 1. **Produces:** `LedgerRow.playMode?: PlayMode | null`.

- [ ] **Step 1: Write the failing test.** A row with `playMode: "online"` draws the tag in both the phone and the desktop layout (2 tags, `data-mode="online"`); `over_the_board` likewise; a row with `null` draws 0.
- [ ] **Step 2: Run it; expect failure.**
- [ ] **Step 3: Implement.** Set `playMode: playModeOf(d)` on **both** row shapes in the competition page (with and without `desk`); if the list query does not select `config`, add it there. Draw the tag on the format line, below the name. On the division page, draw it directly under the `h1`.
- [ ] **Step 4: Run the new test and `division-ledger-unpaid-flag.test.tsx`; expect pass.**
- [ ] **Step 5: Commit** `feat(chess): organiser pages show the play mode`.

### Task 4: Two chess tiles in the builder

**Files:** Modify `components/v2/division-builder.tsx`, `components/v2/rules/division-rules-strip.tsx`, the four `ui.json`. Test: create `components/v2/__tests__/division-builder-chess-tiles.test.tsx`; update `division-builder-online-size`, `division-builder-camera`, `division-rules-strip-draft` and any other builder test that turns online on through the dropdown.

**Interfaces — Consumes:** `PlayModeTag`, keys from Task 1, `onlinePlayShown`, `templateRefusedOnline`. **Produces:** the over-the-board tile keeps `data-sport="boardgame"`; the online tile is `data-sport="boardgame:online"`. Both are in the `division-sport` radio group.

- [ ] **Step 1: Write the failing tests** with `_division-builder-driver.ts`
  - Offered: both tiles exist and are adjacent. Not offered: only `boardgame`, with no type line.
  - Picking Online, a time control and Create posts `sport_key: "boardgame"` and `config.onlinePlay: "lichess"`. Picking Over the board posts no `onlinePlay`.
  - League picked, then Online: the chosen format is one where `templateRefusedOnline` is false, and the Format step reports no problem.
  - Online, then Over the board: the name, category and maximum age typed before are unchanged, and nothing online is posted.
  - The number of **other** sports shown before "Show more" is the same whether or not Online Chess is offered.
  - Review's first row contains "Chess · Online" or "Chess · Over the board"; for football it is unchanged.
- [ ] **Step 2: Run the file; expect failures.**
- [ ] **Step 3: Implement the tiles.**
  - Folding, order and the Show more count stay per sport key. Expand `boardgame` into two tiles only when drawing.
  - Choosing a chess tile from another sport runs `selectSport("boardgame")`, then sets `onlinePlay`. Moving between chess tiles changes `onlinePlay` only, and clears `templatePicked` when `templateRefusedOnline(template)`.
  - While online, `openingTemplate` must also skip the templates `templateRefusedOnline` refuses. Move the `onlinePlay` state above it.
  - Show `PlayModeTag` at the top of steps 2 and 3 for chess.
- [ ] **Step 4: Remove the dropdown from the draft strip.** When `draft` is set, do not draw the `division-online-play` select, its help or its refused note. Keep the camera control and everything else that follows it. The saved strip on an existing division is Task 5's.
- [ ] **Step 5: Change the hint** for clubs offered Online Chess to "The sport can't change after you create the division. For chess, that includes online or over the board." Other clubs keep `divBuilder.sportFixed` as it is.
- [ ] **Step 6: Run the new file and every updated test; expect pass. Commit** `feat(chess): pick online or over the board with the sport`.

### Task 5: The type is locked after creation

Owner ruling 2026-12-21. See the spec section "The type is locked at creation".

**Files:** Modify `server/usecases/divisions/patch.ts`, `server/usecases/online-package/{size,refund,events,index}.ts` (only what existed for switching), `components/v2/rules/division-rules-strip.tsx`, the four `ui.json`, OpenAPI if the error is documented there. Test: create `server/usecases/divisions/__tests__/online-play-locked.test.ts` (follow where the folder's existing DB tests live); update the tests and `e2e/division-settings.spec.ts`, `e2e/mobile/rules-panels.spec.ts` cases that switch an existing division.

**Interfaces — Produces:** `HttpError(422, ..., "ONLINE_PLAY_LOCKED")`.

- [ ] **Step 1: Write the failing server tests**
  - Off to `"lichess"`, and `"lichess"` to `"off"` or `null`: 422 `ONLINE_PLAY_LOCKED`; the stored config, package row and credit balance are unchanged.
  - Re-sending the stored value together with another allowed change: accepted, and the other change is saved.
  - A save that does not name `onlinePlay`: the stored type is kept.
  - Deleting a paid, unopened online division still returns its credits (keep the existing test green).
- [ ] **Step 2: Run them; expect failures.**
- [ ] **Step 3: Implement the refusal** where the stored config is read under the write's lock, before any package or flag work. Compare normalised modes, so `null`, absent and `"off"` are equal.
- [ ] **Step 4: Remove what can no longer run:** the switch-on checks and the switch-off refund in the patch path, the strip's dropdown and its confirm dialog on an existing division, and their dictionary keys in all four languages. Changing the size of an unpaid or unfrozen package, and the refund on delete, must keep working. Keep the missing-link warnings for an online division.
- [ ] **Step 5: Reword the two `danger.archiveOnline.*` messages:** archiving does not return the credits; deleting the division before a round opens does. Confirm that against `divisions/lifecycle.ts` first.
- [ ] **Step 6: Tests that switch an existing division** now create it with the type they need. Remove a case only when switching was its whole subject, and list each removal in the report.
- [ ] **Step 7: Run every touched unit test; expect pass. Commit** `feat(chess): online or over the board is fixed at creation`.

### Task 6: Public surfaces

**Files:** Modify `components/public-site/matches-hub/match-card.tsx`, `components/public-site/register/division-card.tsx`. Test: `components/public-site/__tests__/match-card.test.tsx` and `components/public-site/register/__tests__/division-card.test.tsx`.

**Interfaces — Consumes:** Tasks 1 and 2.

- [ ] **Step 1: Write the failing tests**
  - Match card with `playMode: "online"` and the division shown: the tag has id `mh-play-${fixtureId}`, and that id is in the link's `aria-describedby`, alongside the forfeit and stream ids when present.
  - Without `playMode`, or with `showDivision={false}`: no tag, and `aria-describedby` is exactly as before.
  - Registration card: `play_mode` draws the matching tag in the badge row; `null` draws none; the existing online note is still there when `online_play` is true.
- [ ] **Step 2: Run them; expect failures.**
- [ ] **Step 3: Implement.** Add `"playMode."` to `HUB_DICT_PREFIXES` in `lib/hub-dict.ts`, or the client card prints the raw key; give the `hub-dict.test.tsx` rig a match with a mode. Use `compact` on the match card, so phones show the icon and md and up shows the words. The registration card always shows the words.
- [ ] **Step 4: Run the tests; expect pass. Commit** `feat(chess): public pages show the play mode`.

### Task 7: Browser proof, help and sign-off

**Files:** Modify `apps/web/e2e/walkthrough/division-builder.spec.ts` (around line 836) and any other spec that uses the dropdown **inside the builder**; `apps/web/content/help/getting-started/add-a-division.md`; `apps/web/content/help/sports/chess.md`. Specs that switched an existing division were changed in Task 5; run them here.

- [ ] **Step 1: Extend the walkthrough.** Through the browser, create one online and one over-the-board chess division. Assert the stored `config.onlinePlay` of each, then the tag on the competition page, division page, public match card and registration card. Leave the online division without a registration panel for the match card check, then add one for the registration check.
- [ ] **Step 2: Bring up a server with `seazn-env up --server` (run in the background) and run only the changed specs.** Follow the `seazn-local-env` skill. Paste the counts.
- [ ] **Step 3: Capture every surface at 320, 768 and 1280,** with a 43-character division name, and the builder and match card in all four languages. Check for horizontal scroll and that the images differ. Put them in a new `~/seazn-artifacts/2026-12-21_chess-play-mode-signoff_cpm01/` page, not in the repo.
- [ ] **Step 4: Load the `docs-follow-product` skill** and update the two help pages, plus `divisions/settings.md` (its Online play section) and the refund paragraphs in `sports/chess.md` that mention switching off. Sweep the blog and marketing copy for the old step 3 dropdown; record what is unaffected for the PR body.
- [ ] **Step 5: Commit** `docs(chess): help and walkthrough for the two chess types`.

## After the tasks

Whole-branch review by the Opus `reviewer`, then the owner's per-screen sign-off. Then push, open one PR, and dispatch one full e2e run before merge. Push, PR and merge each wait for the owner.
