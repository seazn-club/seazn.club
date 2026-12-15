# Chess sport page — design

Date: 2026-12-15. Status: APPROVED by the owner (approach and shape approved 2026-12-15, in conversation).
Approval covers the approach and the page shape below; this document is the written design for the build.

## 1. Intent

Chess is the only sport Seazn supports that has no page at `/sports/{sport}`. The product already has a chess
result pad, chess pairings and Swiss/knockout events, and Online Chess on Lichess with credits, fair-play camera
and Match Day round controls. The marketing site has no chess page, no chess link in the Sports menu, no chess
copy in the marketing dictionaries and no chess captures.

This page is the one chess landing page for two audiences:

- **Club organisers** who want to run chess events — Online Chess on Lichess (with the Match Day round panel as
  the arbiter's control surface) or over-the-board events with a phone pad.
- **Players and arbiters** following a chess event on the public hub, or scoring an over-the-board game.

It is the first chess page the marketing site has. The old `/arbiter` page is gone (MD-R3, 2026-11-19); its
round/board controls now live in Match Day's round panel, and the page must call it that.

The page earns chess search demand ("chess tournament software", "online chess tournament software", "Lichess
tournament manager", "Swiss pairing software", "fair-play camera chess", "chess result pad") and ends on the
site's one goal: start free.

## 2. Goals, non-goals, anti-goals

### Goals

- One page at `/sports/chess` that leads with Online Chess and covers over-the-board chess below.
- Every picture is a real capture of the product: a chess public hub page, Match Day's online chess round panel,
  the chess result pad and, where safely capturable, the player's match room / arbiter camera view.
- A working hero model (pure client state, no server) that lets a visitor switch between an Online Chess round
  panel model and an over-the-board result pad.
- Join the existing sport-page system cleanly: Sports index card, Sports nav menu, sitemap, `/llms.txt`,
  breadcrumbs, FAQ JSON-LD, four locale dictionaries.
- No hardcoded prices, no claims the product does not keep, no fake screenshots.

### Non-goals

- No server, API, database or scoring-engine change.
- No new route family: no `/product/online-chess`. The offline-chess-credits spec §15 planned
  `/product/online-chess` for "when real screens can be captured"; this page supersedes that route decision and
  folds its subjects (Online Chess, fair-play camera, round panel, credits) into `/sports/chess`. Building both
  would split the search intent and duplicate the story. Add a one-line note to that spec's §15 pointing here.
- No per-format landing pages. The owner's scope note stands: help is English-only and format pages are not in
  this project.
- No Seazn Demo Club creation. That is the next project after this page; the Demo Club block ships without a link
  until it exists (see §9).
- No live Lichess or camera data on the public page; the hero model is local and deterministic.
- No change to the online-chess PostHog flag or to any product capability.

### Anti-goals

A page that does any of these has failed even if it renders:

- An invented illustration or mockup standing in for a product screen.
- A claim the product does not keep:
  - No "up to 256 players" until the 256-board load run is done (`online-chess-credits-design.md` §15).
  - No claim about real Lichess behaviour at scale beyond what the product/help evidence supports.
  - No league/group/ladder claim for Online Chess; Online Chess runs Swiss and knockout events only.
  - No "arbiter page" link or old `/arbiter` address; the control surface is Match Day's round panel.
  - No price figure in copy; prices are the pricing page's job and move in `stripe-plans.json`.
- Hardcoded English. All four dictionaries (`en`, `es`, `fr`, `nl`), never a fallback string.
- A phone view that is the desktop page shrunk, horizontal scroll at 320, tap targets under 44px, or a page that
  is unreadable with script off.
- Linking the proof block to Seazn Demo Club before it exists in production.

## 3. Approaches considered

**A. Shared generic sport template + a new chess demo family.** Add `chess` to `SPORT_PAGES` and a `ChessDemo`
alongside rally/goal/tennis, then let the shared body render Road/PhoneRow/SplitBand/Ticket/DemoClub/Questions.
Rejected because the shared body's demo family assumes one scoring model and one set of four sport screens; it
cannot present the two distinct halves (Online Chess + over-the-board) or the requested public-hub and round-panel
captures without special cases. It also would put chess images through the generic `${key}HubM / PadM / McM / McD`
naming whether or not those screens exist.

**B. One chess page with a chess body, like cricket (chosen).** `/sports/chess`, its own route branch and body
built from the existing page parts (`PageHero`, `DemoBand`, `Road`, `SplitBand`, `Ticket`, `DemoClub`, `Questions`,
`Closing`), with chess-specific copy, a two-mode hero model and its own real captures. Reuses the layout system and
theme; lets Online Chess lead and over-the-board follow; no new route. Owner approved this shape.

**C. Split into `/product/online-chess` and `/sports/chess`.** The old spec's two pages: one feature page for
online play, one sport page for the rest. Rejected: duplicates the same copy, splits search intent, adds a nav
entry and another page to maintain, and the user asked for one chess page with both. Which half a visitor wants is
a switch inside the page, not a second URL.

**Picked: B.** Owner's directive was "both, your idea and creativity"; the design below is the concrete shape.

## 4. Owner decisions recorded

- Route is `/sports/chess`; both audiences on one page (Online Chess first, over-the-board second).
- Real product pictures are required, specifically a real chess public-hub image and the Match Day round panel
  (the old arbiter panel) for Online Chess.
- Creative direction on layout and copy is the builder's within this document.
- Seazn Demo Club setup is a separate next project **after** this page, not part of this build.

## 5. Page shape

Route under `app/[lang]/(marketing)/sports/[sport]/page.tsx`, with a `key === "chess"` branch before the shared
non-cricket body (like cricket). Metadata comes from `marketingMeta` with `sport.chess.meta.title` /
`sport.chess.meta.description`. Breadcrumbs: Seazn Club → Sports → Chess, with `nav.sport.chess`.

Sections in house order (parts keep their order; chess adds two `SplitBand` sections with their own
`data-section` ids, as cricket already does with `offline`):

| Order | Part / `data-section` | Content |
|---|---|---|
| 1 | `PageHero` (`hero`) + `DemoBand` (`demo`) | Short H1; lede with search words; primary "Try it below" → `#try`; secondary "Start a chess competition" → signup. Demo: `ChessDemo` with Online / Over-the-board switch. |
| 2 | `Road` (`road`) | Three steps, each with a real capture: (1) public hub chess competition — players and parents follow; (2) Match Day round panel — organiser/arbiter runs the online day; (3) phone result pad — scoring over the board. |
| 3 | `SplitBand` (`online`) | "Online Chess on Lichess". Steps: pick a size / turn Online Chess on; players link Lichess; open the round from Match Day; check-in and play, with the organiser able to add time. Figures: player match room at check-in (`chess-room-m`) and a finished game on its public match page (`chess-board-m`); no camera view (a live call is not capturable locally, so none is shown). Copy: Swiss and knockout only, paid once in Seazn credits before the first round, optional Fair-play camera (live view; nothing is recorded — privacy page states it), check-in extensions from Match Day (up to three per board, logged). |
| 4 | `SplitBand` (`otb`) | "Over the board". Result pad (tap winner or Draw; 1 / ½ / 0; optional ending method; Take back), pairing card (board number, colours tracked), Classical / Rapid / Blitz time controls, Swiss/knockout/league etc. Figures: `chess-pad-m` and `chess-pairing-m`. |
| 5 | `Ticket` (`ticket`) | What is on every plan, in four rows: scoring (one-tap result), tables (tie-break cascade: points, direct encounter, wins, Sonneborn–Berger, drawing of lots), formats (Swiss, knockout, league/groups), extras (Online Chess / check-in / camera). Stub: "Add when you want it / Online Chess / On Lichess, paid once in Seazn credits", linking to `#online` (no price). |
| 6 | `DemoClub` (`club`) | Same proof block as siblings, chess text/alt, image `chess-hub-d`. No link: `DEMO_CLUB_HREF` stays undefined until Seazn Demo Club exists. |
| 7 | `Questions` (`questions`) | Five chess FAQs (FAQ JSON-LD via the existing `Questions` part). |
| 8 | `Closing` (`closing`) | Shared closing sub, "Start a chess competition" CTA, pricing link. |

H1 is short; the phrase "chess tournament" sits in the title and lede in every locale (the sport-page tests use
this shape). No section after Closing. All numbers/measurements (max players, prices) stay out unless verified and
sourced from a single authority.

### FAQ topics (answers must trace to help/product evidence)

1. **Can I run a chess tournament online?** — Online Chess plays on Lichess on a Seazn board; Swiss and knockout
   only; rounds opened from Match Day. Do not name 256 or a price.
2. **How does Online Chess cost?** — paid once per division in Seazn credits before the first round, size chosen
   by players; optional Fair-play camera doubles the price; no per-player price shown to players.
3. **Do players need a Lichess account?** — yes, linked from account settings; a player who has not linked waits
   on their board; camera required if enabled.
4. **Can I score over the board?** — one tap decides; draw tile; optional ending method; Take back; pairing card,
   board number, colours; Blitz/Rapid/Classical.
5. **Which formats and tie-breaks?** — Online Chess: Swiss and knockout (including play-offs, double elimination,
   tie-breaks); league/groups/ladder over the board only; tie-break cascade points, direct encounter, wins,
   Sonneborn–Berger, drawing of lots.

## 6. Hero working model (`ChessDemo`)

A small pure client component (`components/marketing/product/chess-demo.tsx`, labels in
`chess-demo-labels.ts`), no network, deterministic, server-rendered opening state, works with script off.

- **Mode switch** — two real buttons, "Online Chess" / "Over the board", `aria-pressed`, default Online Chess.
- **Online mode** — a compact Match Day round-panel model: Round 1 with two boards, one waiting on check-in with
  a deadline and a `+5 min` button, one in play. Pressing `+5 min` moves the deadline five minutes and shows the
  answer line ("Added 5 minutes to board 1"); each board has three extensions, then the button is gone. A
  camera-required chip on the board. No timers/ticking; the initial clock/deadline values are static so tests are
  deterministic. This models the verified check-in extension behaviour in `content/help/sports/chess.md`.
- **Over-the-board mode** — result pad: two named players, colour marker on White, halves reading "Tap to record
  the winner"; buttons White wins / Draw / Black wins; result displays 1–0 / ½–½ / 0–1; optional "How did it
  end?" chips (Checkmate, Resignation; draw agreement) and Take back resets to the opening state. Scoring values
  must come from the engine's `boardgame` declarations, never a table typed into the test/component.
- **No extra CTA inside the demo** — the hero's two buttons are the only calls to action; the demo is illustrative,
  no form, no "join" button and no extra dictionary key.
- **Accessibility** — real `<button>`s, ≥44px, visible focus, `aria-live="polite"` for the answer line, no motion
  that ignores `prefers-reduced-motion`. Demo test ids use a `chess-` prefix for e2e (`chess-demo`, `chess-mode-*`,
  `chess-extend-*`, `chess-result-*`, `chess-undo`).

## 7. Real captures (the picture ledger)

No chess pictures exist in `apps/web/public/marketing/product/`. Add real webp captures with exact dimensions in
`lib/marketing/product-images.ts` (the ledger is re-measured by `parts.test.tsx`). Names must start with `chess-`
(the sport-page "every picture is this sport's own" test). First capture each from a real seeded chess
competition (see §8); never ship a placeholder or illustration.

| Ledger key | File | Size / kind | Screen to capture |
|---|---|---|---|
| `chessHubM` | `chess-hub-m.webp` | 780×1386 phone | Public hub chess competition on a phone: rounds/pairings or standings, real chess names and scores. |
| `chessHubD` | `chess-hub-d.webp` | 1400×840 web | Public hub chess competition on desktop (the public proof picture; use the hub, not a division page). Also used in the DemoClub block. |
| `chessRoundM` | `chess-round-m.webp` | 780×1386 phone | Match Day's online chess round panel on a phone (390px viewport): round at check-in, "2 of 4 players checked in", `+5 min`, the waiting list. Replaces the desktop `chessRoundD` capture, unreadable at 320. |
| `chessBoardM` | `chess-board-m.webp` | 780×1386 phone | A finished online game on its public match page (owner-chosen staging page, read-only capture): result banner, final position, the board with its pieces. Second figure of the Online section (`online.fig2`). |
| `chessPadM` | `chess-pad-m.webp` | 780×1386 phone | Chess result pad on a phone in a Blitz match: colours tracked, "Tap to record the winner", Draw tile, Take back. Also the Sports index card picture (`padOf("chess")`), so it must exist or the index test breaks. |
| `chessPairingM` | `chess-pairing-m.webp` | 780×1386 phone | Pairing card tile asking for board number with − / + and Confirm. |
| `chessRoomM` | `chess-room-m.webp` | 780×1386 phone | Player's Online Chess match room at check-in, with the Fair-play camera tile/status. |
| `chessCameraD` | `chess-camera-d.webp` | 1400×840 web | Arbiter's live camera view (two players' camera tiles, no personal data; use a fixture/test camera). If a safe capture cannot be made, omit this figure from the Online section rather than inventing one. |

Every capture uses the house style in `docs/superpowers/specs/2026-11-16-product-pages-design.md` §8: scripted
Playwright on a local build at `deviceScaleFactor: 2` for web; the phone shots (`*-m.webp`) use the same scripted
phone-viewport browser capture as the existing `*-pad-m.webp` assets (real product screens at 390px width, 2x),
not a mockup — there is no mobile app in this repo. Demo org named "Seazn Demo Club" locally; no Chrome
extension / cursor. Optimise to webp and record the measured sizes.

## 8. Capture prerequisite and Demo Club

Seazn Demo Club does not exist in production; creating it is the explicit next project after this page
(`DEMO_CLUB_HREF` stays `undefined`, and the DemoClub block renders no link). For this page's captures, seed a
local chess competition with:
- an over-the-board chess division with a startable fixture (for pad/pairing captures), and
- an online chess division with `ONLINE_CHESS_ALWAYS=1` and a round at check-in (for Match Day round panel, match
  room and camera captures).

The capture fixture may use the existing seed/showcase tooling, but this project does not create the production
Demo Club org, its persistent content, or its link. Use chess names that match the demo (e.g. Meena A / Ravi A
from the help article) so the demo copy, captures and help agree. If the capture fixture cannot produce a screen,
that screen's figure/story is omitted until it can; never fake it.

## 9. Routes, nav, lists, dictionaries

- `lib/marketing/sport-pages.ts`: append `"chess"` to the end of `SPORT_PAGES` (wave order: append, never reorder).
  Do **not** add chess to `DEMO_SIDES` (chess does not use the shared family demo body). `sportKeyOf("chess")` is
  `"chess"`; dictionary keys are `sport.chess.*` and `nav.sport.chess`.
- `lib/marketing/product-nav.ts`: add `{ key: "nav.sport.chess", href: "/sports/chess", desc: "nav.desc.sport.chess",
  icon: "boardgame" }` to `SPORT_LINKS` before the All-sports entry. `boardgame` is the existing chess drawing in
  `SportIcon`; the link label/description are dictionaries.
- Automatic followers of `SPORT_PAGES`: `app/sitemap.ts` (adds `/en/sports/chess`), `server/llms-txt.ts` (adds the
  same URL with meta title/description — llms test requires `sport.chess.meta.*`), Sports index card
  (`app/[lang]/(marketing)/sports/page.tsx` uses `chessPadM`), `generateStaticParams`, 404 guard.
- Proxy: `/sports/` is already in `MARKETING_PREFIXED`, so `/sports/chess` rewrites to `/{locale}/sports/chess`
  with canonical `/en/...`; no proxy change expected — verify in e2e.
- Dictionaries: add all new keys to `en`, `fr`, `es`, `nl` `marketing.json`, then run `npm run i18n:gen-keys`
  (generated `lib/i18n-keys.ts`). New keys: `nav.sport.chess`, `nav.desc.sport.chess`, and the full `sport.chess.*`
  set (meta title/description, crumb, h1, lede, try, start, demo.*, online.*, otb.*, road.*, ticket.*, club.*,
  faq.1–5 q/a, closing). No hardcoded English.
- SEO: one H1; `<title>` and lede name chess + tournament in every locale (existing sport-page test pattern);
  meta description under ~160 characters; FAQ JSON-LD via `Questions`; breadcrumb JSON-LD via `ProductPage`.
  No prices in meta or copy. `marketingMeta` supplies canonical/OG.
- Help/blog follow product (`docs-follow-product` skill): help `content/help/sports/chess.md` already exists and is
  the source for claims; check the existing chess blog post (`chess-points-and-half-points-1.webp`) and add a link
  or note where the new page is genuinely relevant. Help stays English-only; do not create locale help copies.

## 10. Tests and verification

Follow `docs/superpowers/TEST-STRATEGY.md`; every new invariant states how many items it checked, zero checked is a
failure; derive chess scoring values from the engine, not a typed table; mutate each new guard once.

- **Unit / render** (`sports/__tests__/sport-page.test.tsx`, `sports-index`, `product-images` tests, nav tests):
  - chess page in all 4 locales: one h1, meta title/description, no leaked dictionary keys/placeholders/price
    literals, lede contains search words, section order (`hero, demo, road, online, otb, ticket, club, questions,
    closing`), nothing after closing.
  - every picture is `chess-*` and exists in `PRODUCT_IMAGES`/disk; dimensions ledger matches files.
  - `ChessDemo` unit: mode switch, check-in extension stops after 3, OTB result values derived from the engine's
    boardgame points, Take back restores opening state, opening state renders without script, labels in all four
    locales (no English fallthrough).
  - Sports index includes chess card with `chessPadM` and unique picture count; nav contains chess and `navHrefs`
    resolves; sitemap and llms include `/en/sports/chess` (existing tests pick it up from `SPORT_PAGES`).
- **E2E** (`e2e/marketing-product.spec.ts`): add `/sports/chess` to `PAGES`; add its demo controls to `PAD_KEYS`
  (or an explicit branch) so the ≥44px tap-target check covers them; add it to the no-script section-count table;
  add an interaction test (Online: +5 min; OTB: tap winner, result, Take back; mode switch); ensure every image
  loads, no horizontal scroll at 320/768/1280, no clipped 320 labels, axe serious/critical clean; add chess to the
  Sports index slugs/href test. Run only this spec locally per the standing rule; one full CI e2e before merge.
- **Smoke / regression**: `/sports/chess` (prefixed and unprefixed) 200, `/sports/notasport` 404, `/sports/chess`
  present in sitemap/llms; ensure existing sport pages and `/sports` stay green.
- **Visual**: screenshots at 320 / 768 / 1280 for per-screen sign-off, with no horizontal page scroll; Lighthouse
  measured for the new marketing page (standing rule). Check reduced motion and the four locales for longer copy.
- Verify the **scoped** tests only locally; do not run the full suite.

## 11. Left to the builder

- Exact H1/lede/FAQ wording and the four translations; keep claims inside §5/FAQ and verify each against
  `content/help/sports/chess.md`, the product code and the privacy page before writing it.
- The capture fixture (local seed) and script; record each screen's exact dimensions; omit any figure that cannot
  be captured safely.
- Component structure inside the chess branch, CSS for the chess demo and any small additions to `product.css`
  (house theme tokens only, no new colours).
- Exact `Ticket` row wording and the `#online` stub anchor.
- Capture/asset optimisation pipeline details.
- One-line cross-reference in `online-chess-credits-design.md` §15 noting its `/product/online-chess` route is
  superseded by this page.
- Whether the Demo Club block's image is `chess-hub-d` or another captured hub view (must be a real chess hub).

## 12. Follow-on (not this project)

**Seazn Demo Club setup** is the next project after this page (owner, 2026-12-15). It creates the production demo
club and its persistent chess event(s); once it exists, `DEMO_CLUB_HREF` can be set and the chess page's proof
block links to its finished chess event (an online Swiss when available). Until then the block has no button.
