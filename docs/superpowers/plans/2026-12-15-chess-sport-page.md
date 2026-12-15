# Chess Sport Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `/sports/chess`, the one chess landing page (Online Chess first, over-the-board second), built from real product captures and a two-mode hero demo.

**Architecture:** A `key === "chess"` branch in `app/[lang]/(marketing)/sports/[sport]/page.tsx` (like cricket) composing the existing `parts.tsx` blocks plus two `SplitBand`s (`online`, `otb`). One client island, `ChessDemo`, driven by a pure model; chess scoring values are read server-side from the engine and handed to the island as plain numbers (the `rally-rules.ts` pattern). No server, API, DB or engine change.

**Tech Stack:** Next (this repo's version; read `node_modules/next/dist/docs/` before touching the route), React server components, `mkp-*` styles in `product.css`, vitest (`environment: "node"`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-chess-sport-page-design.md` (owner approved 2026-12-15). House look/capture style: `docs/superpowers/specs/2026-11-16-product-pages-design.md` §8. Claims source: `apps/web/content/help/sports/chess.md`.

## Global Constraints

- New branch `feat/chess-sport-page` in a new worktree off `origin/main`; never the main checkout. One PR. No merge without the owner's go.
- Route is `/sports/chess`. No `/product/online-chess`. No server, API, DB, scoring-engine or PostHog-flag change.
- `SPORT_PAGES`: append `"chess"` at the END (wave order, never reorder). Do NOT add chess to `DEMO_SIDES`.
- Dictionary keys `sport.chess.*`, `nav.sport.chess`, `nav.desc.sport.chess` in all four of `en`, `es`, `fr`, `nl` `marketing.json` (`apps/web/src/dictionaries/{lang}/marketing.json`); then `npm run i18n:gen-keys` and `npm run i18n:check`. Never a fallback English string.
- No price figure anywhere. No "256" / "up to 256 players". No "arbiter page" or `/arbiter` link; say "Match Day's round panel". No league/group/ladder claim for Online Chess (Swiss and knockout only).
- Every picture is a real capture named `chess-*`; never an illustration or placeholder. A screen that cannot be captured safely is omitted, with its figure/story.
- `DEMO_CLUB_HREF` stays `undefined`; the DemoClub block renders no link.
- Tap targets ≥44px, no horizontal scroll at 320/768/1280, `prefers-reduced-motion` respected, page readable with script off.
- Verification is SCOPED only: the specific vitest files and the one e2e spec (`e2e/marketing-product.spec.ts`) against a seazn-env server (`seazn-local-env` skill). Never a bare `pnpm run build`, never the full suite, never a `-g` slice presented as a sweep. Judge vitest only from `--reporter=json --outputFile` (`numPassedTests`/`numTotalTests`, and check `.testResults[].name`), run from `cd apps/web &&`.
- Tests for new work are happy-path plus the anti-vacuity counts (owner 2026-12-14): no mutant sweeps. Derive expected scoring from the engine, never a typed table.
- Load `docs-follow-product` before opening the PR.

## Review Focus

1. **Extension counter past three** — the Online demo's `+5 min` must disappear after the third press, per board, and the other board's counter must be unaffected.
2. **Take back with nothing to take back, and after a draw** — Take back on the opening state is a no-op (or absent); after Draw then Take back the pad returns to the exact opening state, and a different result can follow.
3. **Mode switch loses state** — switching Online → Over the board → Online keeps each mode's own state (decision: state is kept per mode).
4. **Script off** — the server-rendered page shows the Online opening state, all headings and both SplitBands; nothing depends on hydration to be readable.
5. **Long copy at 320** — fr/nl H1, lede, FAQ and chip labels do not overflow or clip at 320 (the e2e clipping scan covers it).
6. **A forbidden claim slipping into a locale** — no `256`, no currency figure, no `/arbiter`, no "league"/"ladder" inside the Online section in any of the four dictionaries.

---

## File Structure

| Path | Responsibility |
|---|---|
| `apps/web/public/marketing/product/chess-*.webp` (6–7) | Real captures |
| `apps/web/src/lib/marketing/product-images.ts` | Ledger entries `chessHubM`, `chessHubD`, `chessRoundM` (phone capture), `chessPadM`, `chessPairingM`, `chessRoomM`, `chessBoardM` |
| `apps/web/src/lib/marketing/chess-rules.ts` | SERVER ONLY. Reads engine `boardgame` scoring + method declarations → plain `ChessRules` |
| `apps/web/src/lib/marketing/chess-demo-model.ts` | Pure state model for the demo (no React) |
| `apps/web/src/components/marketing/product/chess-demo.tsx` | The client island |
| `apps/web/src/components/marketing/product/chess-demo-labels.ts` | `chessDemoLabels(d)` from the dictionary |
| `apps/web/src/components/marketing/product/product.css` | `.mkp-chess*` rules, house tokens only |
| `apps/web/src/lib/marketing/sport-pages.ts`, `product-nav.ts` | Registry + nav |
| `apps/web/src/app/[lang]/(marketing)/sports/[sport]/page.tsx` | The chess branch |
| `apps/web/src/dictionaries/{en,es,fr,nl}/marketing.json` | Copy |
| `apps/web/e2e/marketing-product.spec.ts` | Browser coverage |
| `docs/superpowers/specs/2026-11-23-online-chess-credits-design.md` §15 | One-line supersede note |

---

### Task 1: Real captures and the picture ledger

**Files:**
- Create: `apps/web/public/marketing/product/chess-{hub-m,hub-d,round-m,pad-m,pairing-m,room-m,board-m}.webp` (`round-m` is the phone capture of Match Day's round panel, 780×1386; one phone figure, not a desktop one) and, only if safely capturable, `chess-camera-d.webp`
- Modify: `apps/web/src/lib/marketing/product-images.ts`
- Test: `apps/web/src/components/marketing/product/__tests__/parts.test.tsx` (existing; re-measures the ledger)

**Interfaces:**
- Produces: `PRODUCT_IMAGES` keys `chessHubM`, `chessHubD`, `chessRoundM` (the phone capture), `chessPadM`, `chessPairingM`, `chessRoomM`, `chessBoardM` (no `chessCameraD`: not capturable), each `{ src, width, height, kind }` matching the file's measured size. Sizes per spec §7: phone ≈780×1386, web ≈1400×840 (record the MEASURED values).

- [ ] **Step 1: Stand up the environment** via the `seazn-local-env` skill (`seazn-env up --server`); confirm `show data_directory` is yours. Build only through the skill's script.
- [ ] **Step 2: Seed a local capture fixture** with existing seed/showcase tooling (do not create the production Demo Club): an over-the-board chess division with a startable Blitz fixture (Meena A vs Ravi A) and an online chess division with `ONLINE_CHESS_ALWAYS=1` and a round at check-in, one board waiting, camera required. Keep the fixture script out of the repo unless a showcase script already hosts it.
- [ ] **Step 3: Capture** each screen in the spec §7 table with scripted Playwright (web: `deviceScaleFactor: 2`; phone: 390px viewport at 2x, the same way the existing `*-pad-m.webp` were made), org named "Seazn Demo Club" locally, no cursor/extension. Screens: public hub on phone and desktop, Match Day online round panel (with `+5 min` and the camera flag), pad before a result, pairing card with − / + / Confirm, player match room at check-in. Camera view only from a test camera with no personal data; otherwise skip it.
- [ ] **Step 4: Convert to webp**, name per the table, and look at every file (Read the image) — confirm real chess names/content, no dev overlays, no console chrome.
- [ ] **Step 5: Add the ledger entries** with measured sizes; `kind` "phone" for `*-m`, "web" for `*-d`.
- [ ] **Step 6: Run** `cd apps/web && npx vitest run src/components/marketing/product/__tests__/parts.test.tsx --reporter=json --outputFile=/tmp/t1.json` — expect all passed, and `.testResults[].name` is that file. The ledger re-measure must report ≥1 chess image checked.
- [ ] **Step 7: Commit** `feat(marketing): chess captures and picture ledger`. (No evidence PNGs in the repo; only the shipped webp files.)

### Task 2: Chess rules reader and demo model

**Files:**
- Create: `apps/web/src/lib/marketing/chess-rules.ts`, `apps/web/src/lib/marketing/chess-demo-model.ts`
- Test: `apps/web/src/lib/marketing/__tests__/chess-demo-model.test.ts`

**Interfaces:**
- Produces:
  - `type ChessRules = { points: { win: number; draw: number; loss: number }; methods: { win: string[]; draw: string[] } }` and `export const CHESS_RULES: ChessRules` in `chess-rules.ts`. Read win/draw/loss points from the engine's `BoardgameScoring` (default config) and method ids from `DECISIVE_METHODS` / `DRAWN_METHODS` (`@seazn/engine/sports`, exported from `dist/sports/boardgame`). SERVER ONLY (header comment like `rally-rules.ts`). If `BoardgameScoring` carries no defaults, find the engine's declared default scoring and read that; do not type 1 / 0.5 / 0 into this repo.
  - Model (`chess-demo-model.ts`), all pure:
    - `type Board = { id: 1 | 2; state: "waiting" | "play"; closesAt: number; left: number }` (`closesAt` = minutes after midnight; static opening values, e.g. 18:05)
    - `type Online = { boards: Board[]; answer: { boardId: number; minutes: number } | null }`
    - `type Otb = { result: "white" | "draw" | "black" | null; method: string | null }`
    - `openingOnline(): Online` (board 1 waiting, `left: 3`; board 2 in play), `extend(s: Online, boardId: number): Online` (adds 5 to `closesAt`, `left - 1`, sets `answer`; no-op when `state !== "waiting"` or `left === 0`), `openingOtb(): Otb`, `record(s: Otb, r: "white" | "draw" | "black"): Otb`, `setMethod(s: Otb, m: string): Otb`, `takeBack(s: Otb): Otb` (returns `openingOtb()`), `shown(r: Otb["result"], p: ChessRules["points"]): { white: number; black: number } | null`.

- [ ] **Step 1: Write the failing tests** in `chess-demo-model.test.ts`:
  - `extend` three times on board 1 → `left === 0`, `closesAt` = opening + 15, a 4th `extend` returns an equal state (Review Focus 1); board 2 untouched throughout; `extend` on board 2 (in play) is a no-op.
  - `record(openingOtb(), "draw")` → `shown(...)` equals `{ white: CHESS_RULES.points.draw, black: CHESS_RULES.points.draw }`; same for white/black wins from `points.win` / `points.loss`; assert `win !== draw` so the test can witness a wrong mapping. Report count of results checked (=3, fail if 0).
  - `takeBack(record(openingOtb(), "draw"))` deep-equals `openingOtb()`; `takeBack(openingOtb())` equals `openingOtb()` (Review Focus 2).
  - The demo's method ids used in the labels (`checkmate`, `resign`, `agreement`) are each members of `CHESS_RULES.methods` (win / win / draw), so the chips cannot name a method the engine lacks.
- [ ] **Step 2: Run** `cd apps/web && npx vitest run src/lib/marketing/__tests__/chess-demo-model.test.ts --reporter=json --outputFile=/tmp/t2.json` → FAIL (modules missing).
- [ ] **Step 3: Implement** both modules to the signatures above.
- [ ] **Step 4: Run again** → all pass, confirm `numTotalTests` equals the number written.
- [ ] **Step 5: Commit** `feat(marketing): chess demo model and engine-derived rules`.

### Task 3: `ChessDemo` island and labels

**Files:**
- Create: `apps/web/src/components/marketing/product/chess-demo.tsx`, `chess-demo-labels.ts`
- Modify: `apps/web/src/components/marketing/product/product.css`
- Test: `apps/web/src/components/marketing/product/__tests__/chess-demo.test.tsx`

**Interfaces:**
- Consumes: Task 2 model and `ChessRules`.
- Produces: `chessDemoLabels(d: Dictionary): ChessDemoLabels` (same call shape as `rallyDemoLabels`; labels come from `sport.chess.demo.*` keys, defined in Task 4), and `<ChessDemo labels={ChessDemoLabels} rules={ChessRules} players={{ white: string; black: string }} />` (`"use client"`). Test ids: `chess-demo`, `chess-mode-online`, `chess-mode-otb`, `chess-extend-1`, `chess-result-white|draw|black`, `chess-undo`, plus `chess-answer` for the `aria-live="polite"` line.
- Behaviour (spec §6): two `<button aria-pressed>` mode switch, default Online; Online shows Round 1, two boards, board 1 waiting with closing time, `+5 min (n left)` and a "camera required" chip, board 2 in play; OTB shows a pad (White dot, "Tap to record the winner", White wins / Draw / Black wins, result as the engine's `shown` values with ½ for 0.5, optional "How did it end?" chips limited to `checkmate`, `resign` for a win and `agreement` for a draw, Take back). Mode state kept per mode (Review Focus 3). No timers, no network, no extra CTA, no new dictionary key beyond `demo.*`. Buttons ≥44px with visible focus; CSS uses house tokens only.

- [ ] **Step 1: Write the failing tests** (render to string via the existing `_render` helper; interaction via react-dom/server cannot click, so test what is renderable and keep clicks to e2e):
  - Opening state renders Online mode: contains `chess-mode-online` with `aria-pressed="true"`, `chess-extend-1`, and the camera chip; does not contain `chess-result-white` as visible-active content (OTB markup absent or hidden per the implementation choice — assert whichever the component does, consistently).
  - `chessDemoLabels` returns a non-empty string for every label key in all four locales, and no locale's value equals the English one for the translatable keys (anti-vacuity: count of keys checked reported, fail at 0).
  - Renders no `<form>`, no `<a href`, and no price pattern `[$£€]\s?\d` (no extra CTA).
- [ ] **Step 2: Run** `cd apps/web && npx vitest run src/components/marketing/product/__tests__/chess-demo.test.tsx --reporter=json --outputFile=/tmp/t3.json` → FAIL. (Locale-label assertions stay red until Task 4 lands the keys; run them last.)
- [ ] **Step 3: Implement** the component, labels reader and `.mkp-chess*` CSS. Wire `useReducer` over the Task 2 model, one state per mode.
- [ ] **Step 4:** Tests that depend only on this task pass; defer the locale assertions to the end of Task 4.
- [ ] **Step 5: Commit** `feat(marketing): ChessDemo island`.

### Task 4: Copy in four dictionaries

**Files:**
- Modify: `apps/web/src/dictionaries/{en,es,fr,nl}/marketing.json`, generated `apps/web/src/lib/i18n-keys.ts`

**Interfaces:**
- Produces the full key set, identical across the four files: `nav.sport.chess`, `nav.desc.sport.chess`, and `sport.chess.`{`meta.title`, `meta.description` (<~160 chars), `crumb`, `h1`, `lede`, `try`, `start`, `demo.*` (title, note, and every label Task 3 reads), `road.title`, `road.lede`, `road.{1,2,3}.{h,who,p,cap}`, `online.title`, `online.lede`, `online.{1..4}.{h,p}`, `online.fig1`, `online.fig2` (only if camera captured), `otb.title`, `otb.lede`, `otb.{1..3}.{h,p}`, `otb.fig1`, `otb.fig2`, `ticket.{title,body,kicker,heading,scoring,scoringV,tables,tablesV,formats,formatsV,extras,extrasV,stubTop,stubBig,stubBottom}`, `club.{text,alt}`, `faq.{1..5}.{q,a}`, `closing`}.

- [ ] **Step 1: Write en copy** following spec §5: short H1; "chess tournament" in `meta.title` and `lede`; road order hub → Match Day round panel → phone pad; Online section steps (turn Online Chess on and pick a size; players link Lichess; open the round from Match Day; check-in and play, organiser can add time, up to three per board, logged) with Swiss and knockout only, paid once in Seazn credits before the first round, optional Fair-play camera ("live view; nothing is recorded" — verify against the privacy page before writing); OTB section (tap winner or Draw, 1 / ½ / 0, optional ending method, Take back, pairing card board number and colours, Classical / Rapid / Blitz); Ticket rows scoring / tables (points, direct encounter, wins, Sonneborn–Berger, drawing of lots) / formats / extras with the stub linking `#online` and no price; five FAQs per spec §5. Verify each claim against `content/help/sports/chess.md`, product code and the privacy page; if a claim has no source, cut it.
- [ ] **Step 2: Write es, fr, nl** with the same keys; "chess" + "tournament" words in each locale's title and lede (`ajedrez`/`torneo`, `échecs`/`tournoi`, `schaak`/`toernooi`). Names (Meena A, Ravi A) stay untranslated.
- [ ] **Step 3: Run** `npm run i18n:gen-keys` then `npm run i18n:check` from the repo root; both pass with all four files agreeing.
- [ ] **Step 4: Run** the Task 3 test file again; locale-label assertions now pass.
- [ ] **Step 5: Commit** `feat(marketing): chess page copy in en, es, fr, nl`.

### Task 5: Register the page, build the branch, nav

**Files:**
- Modify: `apps/web/src/lib/marketing/sport-pages.ts`, `apps/web/src/lib/marketing/product-nav.ts`, `apps/web/src/app/[lang]/(marketing)/sports/[sport]/page.tsx`, `docs/superpowers/specs/2026-11-23-online-chess-credits-design.md`
- Test: `apps/web/src/app/[lang]/(marketing)/sports/__tests__/sport-page.test.tsx`, `sports-index.test.tsx`

**Interfaces:**
- Consumes: Task 1 ledger keys, Task 2 `CHESS_RULES`, Task 3 `ChessDemo` / `chessDemoLabels`, Task 4 keys.
- Produces: `"chess"` as the last element of `SPORT_PAGES`; `SPORT_LINKS` entry `{ key: "nav.sport.chess", href: "/sports/chess", desc: "nav.desc.sport.chess", icon: "boardgame" }` immediately before the `nav.sport.all` entry; the chess branch placed before the shared non-cricket branch, rendering sections in this order and `data-section` ids: `hero, demo, road, online, otb, ticket, club, questions, closing` (`SplitBand section="online"` and `"otb"`), `Road` images `chessHubM`, `chessRoundM` (the phone capture), `chessPadM`; Online figures `chessRoomM`, `chessBoardM` (no camera view); OTB figures `chessPadM`, `chessPairingM`; DemoClub image `chessHubD`, `href={DEMO_CLUB_HREF}`; Ticket stub `href: "#online"`; `generateMetadata` already reads `sport.${key}.meta.*`.

- [ ] **Step 1: Write failing tests** in `sport-page.test.tsx` (new `describe("/sports/chess")`, mirroring the cricket block):
  - Per locale: one `<h1>`, h1 equals the dictionary's, `<title>` and lede match the chess+tournament SEARCH regex for that locale, no leaked keys (`/(sport|product)\.[a-z]+\.[a-zA-Z0-9.]+/`) or `{placeholders}`.
  - `sectionOrder` equals `["hero","demo","road","online","otb","ticket","club","questions","closing"]`; nothing after closing.
  - Every `<img>` on the page has a src starting `/marketing/product/chess-`, and the count is ≥ 6 (fail on 0).
  - Online section text contains none of `/256|[$£€]\s?\d|arbiter|league|ladder/i` in any locale (checked count 4).
  - Ticket contains `href="#online"`; DemoClub contains no `<a` pointing to a demo club.
  - `chess` is the last entry of `SPORT_PAGES`; `navHrefs` includes `/sports/chess`; `isSportPage("chess")` true.
  - In `sports-index.test.tsx` nothing new is needed beyond the loops already iterating `SPORT_PAGES`; confirm the card for chess uses `chess-pad-m` and the unique-picture count equals `SPORT_PAGES.length`.
- [ ] **Step 2: Run** the two files with the JSON reporter → FAIL.
- [ ] **Step 3: Implement** the registry, nav entry and chess branch. Pass `CHESS_RULES` and demo players to the island as plain props. Add the `mobileApp` prop only if the cricket branch's reason (phone app screens) applies; otherwise omit it.
- [ ] **Step 4: Run** both test files, plus the scoped tests that follow `SPORT_PAGES` (`src/app/__tests__/` sitemap test, the `llms-txt` test, the nav test, `proxy-i18n.test.ts` if it lists sport routes) → all pass; confirm `.testResults[].name` shows each file and `numFailedTests: 0`.
- [ ] **Step 5:** Add one line to `online-chess-credits-design.md` §15 saying `/product/online-chess` is superseded by `/sports/chess` (spec 2026-12-15).
- [ ] **Step 6: Commit** `feat(marketing): /sports/chess page, nav and registry`.

### Task 6: Browser coverage

**Files:**
- Modify: `apps/web/e2e/marketing-product.spec.ts`

**Interfaces:**
- Consumes: Task 3 test ids.

- [ ] **Step 1: Extend the spec:** add `"/sports/chess"` to `PAGES`; add a `PAD_KEYS` entry for it (`[data-testid^="chess-result-"]`, count 3, run in OTB mode via the explicit branch the tap-target check uses, plus `chess-extend-1` for Online); add it to the no-script section-count table with the nine sections; add `chess` to the Sports-index slugs/href test.
- [ ] **Step 2: Add the interaction test:** Online: press `chess-extend-1` → `chess-answer` reads the "Added 5 minutes" line and closing time moves +5; press twice more → the button is gone. Switch to Over the board → tap `chess-result-draw` → result shows ½ on both sides → `chess-undo` → opening state; switch back to Online → board 1 still shows no extensions left (Review Focus 3).
- [ ] **Step 3: Run only this spec** from `apps/web` against the seazn-env prod server with the right `E2E_PROD_TARGET`/`BASE=http://localhost:…` (not 127.0.0.1) and `--project` for every width project it defines, not `-g`. Expect: images load, no horizontal scroll at 320/768/1280, no clipped 320 labels, axe serious/critical clean, tap targets ≥44.
- [ ] **Step 4:** If a serial group goes red, fix and re-run until a full pass completes (the count is a floor).
- [ ] **Step 5: Commit** `test(e2e): /sports/chess page and demo`.

### Task 7: Visual sign-off, help/blog follow-product, PR

**Files:**
- Modify (only if the sweep says so): `apps/web/content/help/sports/chess.md`, `apps/web/content/blog/chess-points-and-half-points.md`

- [ ] **Step 1: Screenshots** at 1280, 768 and 320 for `/en/sports/chess`, plus fr and nl at 320; check no horizontal scroll, reduced-motion, and every figure is a real capture. Serve for sign-off on the local `:8765` server, not an artifact; no PNGs in the repo.
- [ ] **Step 2: Use the page by hand** in a browser (both demo modes, nav menu, Sports index card, footer/sitemap link) and write down what you saw per screen.
- [ ] **Step 3: Lighthouse** the page (mobile) and record Performance/SEO/Accessibility scores in the PR body.
- [ ] **Step 4: Load `docs-follow-product`:** add a link or sentence to the help chess page and the chess blog post only where the new page is genuinely relevant, or write in the PR body why neither is affected. Help stays English-only.
- [ ] **Step 5: Whole-branch review** with the OPUS `reviewer` agent (owner 12-14), then fix findings; push; open the PR with a "Found, not fixed" section; run ONE full CI e2e before merge. Do not merge without the owner's go.

---

## Self-review

- **Spec coverage:** §5 sections and FAQs → Tasks 4, 5; §6 demo → Tasks 2, 3, 6; §7 captures → Task 1; §8 fixture → Task 1; §9 routes/nav/dictionaries → Tasks 4, 5; §10 tests → Tasks 2, 3, 5, 6, 7; §11 Demo Club omission → Global Constraints and Task 5; §9 help/blog → Task 7; non-goal cross-reference note → Task 5 step 5.
- **Open premise to confirm in Task 2:** that `BoardgameScoring` exposes default win/draw/loss points readable without a config. If not, the engine's own declaration of chess scoring is the source; do not type the values.
- **Ordering:** Tasks 1→2→3 are independent of dictionaries except the label assertions; Task 5 must not merge before Task 4 or every `SPORT_PAGES`-iterating test (index, sitemap, llms) goes red on missing keys.
