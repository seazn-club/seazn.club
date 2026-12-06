# Hall TV: court screens and the slideshow redesign

Status: APPROVED by owner 2026-12-06. Scope of the first plan: shared base + court board + court wall (slideshow later, own spec). Nothing is built.
Mocks: `.superpowers/brainstorm/25747-1796565598/content/hall-tv-court-as-stage.html` (layout and mood only; the build uses the sport palette, not the mock hexes).

## 1. Intent

Seazn has no screen a hall can put on a TV that feels like real TV sport. Today's slideshow (`components/v2/slideshow.tsx`) rotates standings, fixtures and bracket on a poll, has no per-sport look, and no per-court view. Two products, one shared base:

1. **Court screens** (built first): a **court board** (one match on one court, big) and a **court wall** (every court, small boards in a grid).
2. **Slideshow** (built second): the rotating channel (standings, fixtures, bracket, results, live scene), redesigned on the same base and designs.

Why: scorenow.app showed the market wants zero-friction (no account, no install, QR remote, kiosk TV). We already cover its features; we lack the court-level TV surface and the short link. We do NOT integrate scorenow.

## 2. Goals, non-goals, anti-goals

Goals
- A hall TV or stream shows one court's live match, legible from across a hall, per sport.
- One shareable short link per court and one for the whole competition wall. No login, no install.
- Scoring from a phone via QR on the screen (switchable).
- Quick match gets a default court screen.
- Palette, tokens, live transport and tests mirror the per-sport overlay architecture. One authority per fact.

Non-goals
- No integration with scorenow.app.
- No rotating QR tokens, no TV pairing flow (possible later).
- No "bright venue" high-contrast variant (deferred).
- No new scoring engine, no new realtime topic family unless the builder finds the division nudge insufficient.
- No admin mobile polish (`/admin` gallery is 1280-only).

Anti-goals (failure even if it works)
- The scoring QR leaks onto the stream scene or the public kiosk.
- A screen that polls on a timer where the overlay does not.
- A look that is a generic scoreboard instead of "the court is the stage".
- A second colour authority beside `sport-theme.ts`.

## 3. Constraints

- Overlay import boundary: `designs/**` is draw-only, sport-free core, no data fetching (mirror `2026-11-29-per-sport-overlay-design.md`).
- Live transport: reuse the overlay pattern (`use-overlay-live.ts`); no timed polling. Without the `realtime` entitlement, fall back to polling.
- UI bar: mobile + desktop for any non-admin surface (320 / 768 / 1280, no horizontal scroll). The TV surface itself is 16:9 and verified at TV sizes plus phone for the management UI.
- All new strings in the 4 locale dictionaries (run gen-keys).
- Help/blog/marketing follow the product in the same PR (docs-follow-product).
- Scoped tests only; e2e through CI dispatch by the orchestrator.
- Name masking applies (`BOX_NAME_MAX_CHARS`, `lib/name-display.ts`).
- Entitlement (my recommendation, not a ruling): board and wall free and public like the kiosk; push gated on `realtime`.

## 4. Approaches considered

- A. Extend `slideshow.tsx` with court slides. Cheapest, but keeps the poll, has no per-sport design, and welds the two products together.
- **B. Mirror the overlay architecture (chosen).** Sport-free stage core, scene registry, per-sport draw-only designs, palette from `sport-theme.ts`, overlay live transport, contract / lookup / import-boundary tests, an admin gallery. More upfront work, but the slideshow reuses everything and sport designs scale like the overlay's.
- C. Reuse the overlay scenes directly on a TV route. Fast, but overlay scenes are lower-thirds for a stream, not full-screen; wrong composition.

## 5. Decisions (as agreed with the owner)

### 5.1 Structure and order
Shared base (small) → court board + wall → slideshow reuses the same designs and palette.

### 5.2 Look
- The court is drawn; the score sits inside each half. Huge condensed numerals, normal-width names (one family, two widths; mock used Archivo).
- One signal colour means live or serving.
- Colour: palette comes from the sport (`sport-theme.ts`, tokens `--sport-*`); no separate indoor/outdoor palettes. Team colour comes from the entrant (`team_display_v` via `team_id`) when it passes contrast; otherwise two fixed side tones from the sport palette (individuals and pairs have no colour). Org brand colour takes the one existing slot (watermark and sponsor lockup). Mock hexes are placeholders.

### 5.3 Screen links
- Short link `seazn.club/tv/{code}` (route name is my proposal). 8 characters base32, revocable, regenerable, no login.
- One link per court; one for the competition wall.
- No general short-link feature exists (`/s/<CODE>` is sponsor-only). This is a new table and route, not a reuse. The code is a lookup key, not a credential for scoring.

### 5.4 Two QRs on the court board
- **Follow QR: REMOVED by owner ruling 2026-12-06.** No follow QR on court screens or the slideshow; the scoring QR is the only QR on any TV screen.
- **Wall size: max 9 courts per screen (3x3), owner ruling 2026-12-06.** More courts rotate in pages of 9 every 15 s.
- **Scoring QR**: right corner, per-link setting.
  - Default **off** for organiser courts.
  - Default **on** for quick match (owner confirmed 2026-12-06), checkbox visible so the guest can turn it off.
  - Minted for the court's current match only; valid until that match ends or the organiser revokes it.
  - Shown ONLY on the shareable screen link. Never on the stream scene or the public kiosk.
  - A link with the scoring QR on is marked private in the organiser UI.
  - No rotation for now.
  - Every QR carries the Seazn logo (`renderSeaznQr`).

### 5.5 Quick match
- No courts, so one implicit court per quick match, resolving to the live match, else the next unplayed.
- "Show on a TV" button next to Share creates the link on tap (not automatically).
- Between matches: interlude with no countdown; after the last match: standings.
- The link dies with the quick match (sweep deletes it).

### 5.6 Data and live
- Existing: `courts`, `fixtures.court_id`, `scheduled_at`; public `HubMatch` has only `courtName` / `venueName` strings; set scores in `summary.detail.sets`.
- Needed: a public court read model (court → current fixture → scoreboard) that does not need org auth; serving side added to the spectator read model where the sport has one (badminton never names the server: do not invent it).
- Live: resolve court to current fixture, re-read on the existing division nudge. No new per-court topic unless proven needed.
- Entitlement fallback: poll without `realtime`.

## 6. Left to the builder (verify first; do not trust this doc)

- Whether quick-match fixtures in the system org `seazn-quick-matches` are publicly readable by the court read model.
- How guest-typed names pass through masking.
- Whether serving side can be added to the spectator read model, per sport.
- Exact credential minting for the match-scoped scoring QR (`server/usecases/device-links.ts`, `/score/{token}`, `expires_at`), and how "ends with the match" is enforced.
- Table shape, RLS and revocation for `/tv/{code}`.
- Wall: how many courts before the grid degrades; idle-court rendering.
- Per-sport design list for v1 (badminton/tennis/etc. first; the rest fall back to a generic design via `designFor`).
- Slideshow migration: what happens to `app/slideshow/*` and the public kiosk `present` routes (keep working until replaced; ~18 e2e specs, ~12 unit tests depend on them).

## 6b. Builder-check calls (my calls, 2026-12-06; owner may overrule)

- Live mechanism: the board subscribes through the overlay live hook for its CURRENT fixture and re-subscribes when the court's current fixture changes; the wall uses the division nudge across the divisions its courts touch. Stale/health states follow the overlay's.
- "Stream scene" = the existing overlay scenes and the public kiosk only. A court-board browser-source scene is NOT in this build. The "no scoring QR" negative test runs against those existing renderers plus its positive pair on `/tv/{code}`.
- Court resolution (organiser): live fixture on the court; two live at once is bad data (a court holds one match at a time): show the earliest-started only, no chip, no second match on screen; none live -> "up next" interlude (next scheduled by `scheduled_at`), no countdown; day over -> standings. A court link is scoped to (competition, court), since courts are org-level.
- Who may create/revoke: anyone who can manage that competition today (existing permission); no plan limit on link count. Quick-match guest is authorised by holding the `/q/<token>` credential.

## 6c. Owner rulings (2026-12-06: "approve and apply rec")

1. Orgs without `realtime`: timed poll every 10 s; orgs with `realtime` get push.
2. Scoring QR: server mints for the court's current match while the toggle is on. Anyone holding the screen code could score that match; mitigated by default-off, private marking, match-scoped expiry.
3. Slideshow is OUT of this plan. Plan = shared base + court board + court wall. The slideshow gets its own spec afterwards.

## 6d. Slideshow design notes (for its own spec later; owner 'apply rec' 2026-12-06)

- Slideshow bottom strip: sponsor lockup only, thin like the court board's. No chips, no QR.
- Live match scene holds 10 s; other scenes default 9 s; seconds per scene configurable.
- Slideshow link format: same `seazn.club/tv/{8-char code}`; needs its own link kind ('slideshow') on the same route, added in the slideshow's own plan (Task 1 builds court, wall and quick-match kinds only).
- Several live matches: Live scene shows one per turn, N live = N turns ordered by start time, rail "Live 1 of N".
- Empty scenes are skipped; rail lists only scenes with content. Bracket with unknown pairings is drawn with TBD slots. Before the event: one holding scene (name, start time, sponsor). After the last match: champion scene, with Table/Bracket/Results staying on the rail behind it.
- Mocks: `~/seazn-artifacts/2026-12-06_hall-tv-court-screens/` and `.../2026-12-06_hall-tv-slideshow/`.

## 7. Found, not fixed (for a future PR body)

`lib/realtime.ts:193` dual-publishes division nudges publicly, so `division:{id}` is joinable with the anon key regardless of the `realtime` entitlement.

## 8. Tests owed (house rules)

Unit + e2e + smoke + regression per task; anti-vacuity counts; mutate each guard once; sequence tests (second call, after void, another sport); contract / lookup / import-boundary tests mirroring the overlay; a test that the scoring QR never renders on the stream scene or public kiosk (positive pair included).
