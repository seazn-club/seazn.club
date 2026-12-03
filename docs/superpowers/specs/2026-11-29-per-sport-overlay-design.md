# Per-sport stream overlay — design

Date: 2026-11-29 · Status: **complete — owner rulings R1–R12, answers §9** · Session: `overlay`
Mock of record: `http://127.0.0.1:8765/2026-11-29_cricket-overlay-mockups_ovc29a11/v4.html`
(file `~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11/v4.html`; v1–v3 beside it show how we got there).

## 1. Intent

The owner's verdict on today's overlay: **"it looks generic, not like real TV sport"**.
Today one overlay page draws every sport through one generic model and one of two shared looks, *bar* or *bug*.
The owner's rulings (quoted, keep the words):

- 2026-11-28: "also want to redesign our all overlays pages per sport. there shound't be a bar or bug, we will create a overlay page per sport per design. most of of the sprot for now start with one design which is default"
- 2026-11-29: "no shared bar, each sport its own design and bar/bug is a overlay position we have now today."
- 2026-11-28: never cut or simplify animation to save heat ("make sure that we can use great and good animation"). Any CSS animation is allowed.
- 2026-11-28: no timed polling; updates come by realtime messages. Keepalives, silence timeouts and one read of current state on load and after each reconnect are OK.
- 2026-11-28: the score is always inside the video (no Seazn player drawing over it).

(The 11-28 rulings reached this session via the Stage A session's handover; the 11-29 brainstorm rulings below were
given in this session.)

Brainstorm rulings, 2026-11-29, this session:

| # | Ruling | Owner's words |
|---|---|---|
| R1 | First wave is **cricket only**. | "1 Cricket" |
| R2 | Cricket's look starts from the spike (`seazn.club.capture` branch `spike/phone-overlay`, `overlay-spike.html`). | "Yes" / "try to look spike example html" |
| R3 | One design per sport, called **Default**; the bar/bug picker goes. | "just start with default option" |
| R4 | The other ten sports keep today's **bug** as their Default until each gets its own design; every sport is redesigned later, one at a time. | "A but we want to redesign all looks in all sport" |
| R5 | Layout **A, "Broadcast strip"**, at **v4 size** (20% smaller than v3, same proportions as v3). | "yes v3 A" → "Ok v4 only" + "not aligned well like v3" |
| R6 | Strip sits **flush on the bottom edge**; text inside a safe inset. | "why don't use bottom of all spaces, start from bottom?" |
| R7 | **Over summary**: this over's ball chips in the strip, plus an end-of-over card. | "and also over summary?" |
| R8 | **SEAZN LIVE** tag has a transparent background. | "make transparant Seazn Live" |
| R9 | The **match tag** ("T20 SEMI-FINAL · HAWKS v ROYALS") shows only sometimes: on load, at end of over, at the innings break. | "can we show between sometimes? like whenever over completed" |
| R10 | **Sponsor tier sets prominence**: title = permanent "presented by" lockup + innings-break banner; gold = banner; silver = lower third; partner = chip. | "yes to tiers" |
| R11 | The **gold banner airs after the over card**, never beside it. | "gold after over card" |
| R12 | Build approach **B**: a sport-free core under one design module per sport, chosen by sport. | "B" |
| R13 | **Match screens on every host**: Starting soon, toss, result, stream ended (Final) and Reconnecting show on phone, OBS, YoloBox and compositor alike, not only the compositor. | "Where it shows today - must be every host right" |
| R14 | Seazn Club logo as a faint top-right watermark replaces SEAZN LIVE and the bottom-right "Powered by" badge. | "can we have seazn club logo with opacitiy low?" / "agree" |
| R15 | Football, hockey, ice hockey: **top-left bug** (option A). | "A for all three" |
| R16 | Match screens: Starting soon A, Toss B, Result A, Stream ended A (no farewell copy; decided / undecided / abandoned), Reconnecting A. | "apply rec", "Why Thank you message, rmove ?" |
| R17 | One partner per break; Result → stream ended after 60 s on non-compositor hosts. | "one partner per break, 60s ok" |
| R18 | Data the engine has but the overlay does not receive yet is BROUGHT onto the overlay wire, not designed around: tennis live points, deuce/advantage and tiebreak points (`detail.game`/`gameKind`, `lib/score/levels.ts:83` — found already ON the wire and readable, plan F13; the overlay design must read them); the server for badminton, table tennis and volleyball (`setbased/kernel.ts:1441`, omitted from `summary.detail`; side only — the engine never names badminton's serving player, plan F14); cricket's partnership, run rates, fours/sixes/strike rate, target and raw `scheduled_at` (T5). The group 2 serving side ships in THIS plan (T5b); group 1 and group 3 wire data ride in each group's own design plan. | "Data the overlay doesn't receive yet - use it then?" |
| R19 | Group 2 (tennis, badminton, table tennis, volleyball): **option A** for all four (mock `2026-11-29_overlay-group2-sets_g2s29d03`). | "apply all rec" (2026-11-29) |
| R20 | Scene backdrops: Starting soon, Reconnecting and Stream ended are **see-through** on phone/OBS/YoloBox hosts; the compositor host keeps a solid backdrop (resolves I12 + N11). | "apply all rec" |
| R21 | At a major break the **operator's manual sponsor pick beats the title sponsor**; the title sponsor takes the slot only when the operator picked none (resolves I19b). | "apply all rec" |
| R22 | Player cards show **initial + surname** ("R. Okafor"); the full-name rule of the long-name ruling still applies to team names. | "apply all rec" |
| R23 | The sponsor banner **grows to fit a long sponsor name** (up to its max width, then shrinks text to 75%, then ellipsis) rather than truncating at a fixed width. | "apply all rec" |
| R24 | Seazn logo watermark at **65% opacity** (`LOGO_WATERMARK_OPACITY = 0.65`). | "apply all rec" |
| R25 | The match timer moves **into the score box header** for sports with no game clock; cricket drops the timer entirely (resolves N10). | "apply all rec" |
| R26 | The bar/bug picker becomes an **Overlay preview** card, shown ONLY on the match stream panel's **OBS overlay** tab and on the club **Streaming** page (org-level, with a made-up sample match and a sport switch). The **Phone** tab gets no preview (not repeated; saves space). Scene chips: Live · Break · Starting soon · Reconnecting · Result · Stream ended. The preview draws scenes as viewers see them on that host (see-through on OBS, R20). No design picker; one line "Design follows the sport". Supersedes §6.8's "no replacement control". | "apply rec to all except the overlay preview … available under OBS tab and as well as Streaming Menu so dont repeat the same and eat the spaces" (2026-11-30) |
| R27 | **No Score timing control.** The "Score timing" row (match panel) and the club-level timing setting go, with their stored overrides; the delay becomes server-owned only: `overlayDelayDefaultMs(court)` (`server/relay/config.ts:285-294` — 3.1 s composed, 0 s court; provisional, C11 re-measure owed). The "8 s" in the owner's screenshot came from the first mock draft, not the product. Interpretation of "assume that there is no scoring timing as well" — owner to correct if the delay itself should go. | "assume that there is no scoring timing as well" (2026-11-30) |
| R28 | Reconnecting copy is host-aware: compositor keeps "Camera reconnecting, back shortly"; phone/OBS say **"Score reconnecting, back shortly"** (4 locales) (review-4 I-2). **Superseded on the phone and browser hosts by G10 F2 (owner 2026-12-03, "all 3 in this PR", from a capture finding): a Reconnecting SCORE draws no centred card there. The design keeps the last panel and the core adds ONE small line (the stale marker, `core/stale-marker.tsx`) carrying the same words, placed outside every band an item airs in (`staleMarkerBoxFor` over the design's panel, lockup, sponsor slots, `airBands` and the watermark). The signed Reconnecting A card stays the compositor's (camera/stream lost).** | "apply rec" (2026-11-30) |
| R29 | A sponsor roster write (assign, remove, reorder, tier change) sends the fixture-changed nudge to every fixture of that org that is in play or has a live stream session, so an open overlay picks it up within seconds without a poll (plan G-1/F15). | "apply rec" (2026-11-30) |
| R30 | Group 3 (chess/boardgame, carrom, generic): design A per mock `g3o29e05`. Carrom gets engine-declared breaks `board_end` (minor) and `game_end` (major) — an engine release; moments built in order chess result → carrom boards → generic scoring action; chess shows no clock until a clock source is pinned — lead: online play already reads Lichess clocks (`server/external-play/`, fixture `__fixtures__/lichess/export-live-clocks.json`), so online boards likely can, over-the-board cannot; keep the header strip at phone size. Group 3 lands in its own plan. | "apply rec" (2026-11-30) |
| R31 | **Keep "Camera only (no score)"** under Go live, unchanged (`stream.mode.*`). The per-sport overlay does not touch the mode; a camera-only stream carries no overlay, so no scenes and no sponsors. | "keep it" (2026-11-30) |
| R32 | **Offline (over-the-board) chess:** rarely streamed; when it is, the overlay does NOT follow the physical chess clock — no clock is drawn for OTB boards, ever (supersedes R30's "until a clock source is pinned" for OTB). Online boards may still show the Lichess clocks external play already reads; that is the group 3 plan's call. OTB chess overlay is low priority within group 3. | "Also Chess Offline, mostly people don't stream in case they are streaming, we don't follow the offline timer" (2026-11-30) |
| R33 | Group 1 event minute = the on-screen clock's minute: `38:05` → `38'`, `45+2:10` → `45+2'` (groups plan Q1/C4). | "apply rec" (2026-11-30) |
| R34 | Football cards follow Law 12: a second yellow counts as a yellow AND a red (groups plan Q2/C6). | "apply rec" (2026-11-30) |
| R35 | Football sin bin is not drawn in this round; later as a timer like hockey's green card (groups plan Q3). | "apply rec" (2026-11-30) |
| R36 | Tennis doubles: the serving SIDE only, no serving partner named (groups plan Q4). | "apply rec" (2026-11-30) |
| R37 | Singles sports: the score box uses the short code (long-name rule); player cards use initial + surname (R22). The groups plan's C5 ("full name, also for singles") is overruled (groups plan Q5). | "apply rec" (2026-11-30) |
| R38 | Raw person ids in hockey/ice hockey `summary.detail` (`period/kernel.ts:2887-2891`) are STRIPPED from the overlay wire in the groups plan's G2, not just noted (groups plan P12/Q6). | "apply rec" (2026-11-30) |
| R39 | Event minute for the period sports (groups plan I6): field hockey shows the cumulative match minute (`28'`); ice hockey shows period + elapsed time in the period (`P2 07:23`); football stays R33. | "apply rec" (2026-11-30) |
| R40 | **Undo works for every sport event on the overlay.** When the scorer undoes or corrects an event (take back, Correct, void), everything the overlay drew from it is reversed: the score and every derived number, a queued moment is dropped, an on-air moment/card/slab is pulled, a break or break card it opened closes (and its sponsor airing is not counted twice), cards/penalty counts, HT/END state, server marker, set/game columns, shoot-out kicks, MATCH WON/Result. Each plan proves it per sport × event kind through the REAL undo path (pad → engine → wire → overlay), not a fixture, with a positive and negative pair and a count of cases checked. | "Make sure that undo works in all sport event" (2026-11-30) |
| R41 | **Chess never shows a clock on the overlay**, online or over-the-board. Online games already show their clocks on the Lichess board a club would screen-share; an overlay copy would duplicate it and lag. The group 3 plan's optional online-clock task (H10) and its mock frame are dropped. Supersedes R30/R32's online-clock allowance. | "yes drop it" (2026-11-30) |
| R42 | Carrom's engine release reaches the app with W6's 11.x engine bump, not a separate major bump (group 3 Q1). | "apply rec for the rest" (2026-11-30) |
| R43 | Group 3 build order: carrom → generic → chess (group 3 Q3). | "apply rec for the rest" (2026-11-30) |
| R44 | Singles carrom/generic slabs name the side as initial + surname (R37) (group 3 Q4). | "apply rec for the rest" (2026-11-30) |
| R45 | Carrom "other" umpire adjustments: no slab; the score just changes (group 3 Q5). | "apply rec for the rest" (2026-11-30) |
| R46 | A drawn chess game that goes to a tie-break shows a DRAW slab (group 3 Q6). | "apply rec for the rest" (2026-11-30) |
| R47 | Chess header shows the time control as a static label ("RAPID 15+10") — a label, not a clock (group 3 Q7). | "apply rec for the rest" (2026-11-30) |
| R48 | Carrom breaks are always on; no setting to turn them off (group 3 Q8). | "apply rec for the rest" (2026-11-30) |
| R49 | **Short codes fixed in the groups plan's G5a** (groups plan P13): a person shown under a consent-masked name ("Arun K.") takes the code from the FIRST name (`ARU`), not the masked last word (`K`); a pair entrant shows both partners' initials (`O/P`), not the second partner's surname (`PAT`). One function (`lib/public-site.ts` person ladder / `server/overlay/page-facts.ts` `disambiguatedShorts`); applies to every sport's box, the legacy bug included. | "apply rec, fix it in G5a" (2026-11-30) |
| R50 | **Overlay stays in `apps/web` for now, behind a hard import boundary.** `components/overlay/designs/**` may import only the frame contract (`designs/types.ts`), shared overlay styles/tokens, React and pure `lib/` helpers that themselves import no server code — never `@/server/**`, `server-only`, the DB/Supabase clients, `next/*` data APIs, or the core/live modules. Enforced by an ESLint `no-restricted-imports` block AND a vitest import scan (anti-vacuity count). Split to its own package/service only on a real trigger: the compositor bundling the overlay locally, overlay load hurting the web app, or release cadence colliding. | "Do you think that can we separeate the overlay service…" → "apply rec and fix it" (2026-11-30) |
| R51 | R49's short-code fix applies on **all three surfaces**: the overlay, the match centre and the public hub (one shared function). AND the box shows the **name itself when it is short**, the 3-letter code only when the name is longer than **X** characters (team name; a person's surname, or the masked "ARUN K." form; a pair always uses `O/P`). **X = 8** (owner "stay at 8", 2026-11-30; 12 considered and declined: 9–12-char names would shrink to 75% and the box width would vary per match), one shared constant every surface and test imports; R37's "box uses the short code" is amended accordingly. | "apply rec, fix in all three and but only use short NAme if more than x letters ?" (2026-11-30) |
| R52 | Carrom's BOARD n slab is **position-keyed by board number** (registered in T3's `POSITION_OF`), so a Correct of breaker or queen coverer after the slab finished updates silently and never re-airs; a genuinely new board still airs once (group 3 Q9). | "Q9 Ok" (2026-11-30) |
| R53 | **The phone is the primary host.** Since Stage A every stream's overlay is drawn by the phone (`STAGE_A_START_MODE = "passthrough"`, `lib/stream-settings.ts:31`); the compositor stays compiled and tested but is never started. E2E and real-path proofs run on `host=phone` first; compositor rows stay as a second host (the code remains); no new compositor-only work. Sponsor AIRTIME on phone streams (`sponsor_airings` is compositor-only today) is raised with root as a Stage A follow-up, not built here. | "yes" (2026-11-30) |
| R54 | **Correct must never show both events.** The pad's Correct sends the corrected event and the void of the old one as two requests (`runAmend`, `pad-host.tsx:1729-1733`); a read between them may show both (a flashing BOARD k+1, a momentary 2–0). First CONFIRM by running the real pad path (not by reading). If confirmed: Correct becomes ONE request that voids and re-records atomically (one transaction, one nudge) — its own Opus task in the groups plan, with a test that drives the real pad. Never "void first, then re-record" (a failed second call loses the event). | "Ok" (2026-11-30) |
| R55 | **Atomic Correct ships as its own PR, outside the overlay plans** (amends R54's placement). The probe CONFIRMED (15/15, real pad pipeline + engine fold) that Correct sends the replacement, then the void after its ack: every server reader sees both events for one round trip (~160 ms; ~3 s on a slow ack; ~15 s with void retries; for ever if the void is refused) — football 2–0, carrom 2 boards. Read-only finding: a Correct of a match-deciding event is refused (the replacement is fold-validated against an already-decided match). Fix: one request that voids and re-records in one transaction, validated as the stream WITHOUT the voided event plus the replacement; one realtime nudge; survives the pad's offline queue. The overlay plans gate their Correct rows on it. | "apply rec" (2026-11-30) |
| R56 | **A corrected event never re-airs its pop-up** (goal, BOARD, GAME WON, MATCH WON, the break and its sponsor). The atomic Correct links the replacement to the event it replaces; the overlay guard treats the replacement as the SAME moment (same id), so an on-air item updates silently and a finished one stays finished. | "apply rec" (2026-11-30) |
| R57 | **Sponsor logos download when the stream starts**: the overlay page preloads every on-stream sponsor's logo at load, so no image downloads mid-stream and no card shows a blank logo (cricket plan T4). | "apply rec" (2026-11-30) |
| R58 | **A correction that changes the event's KIND never re-airs either** (FOUR→SIX, goal→own goal, caught→bowled): strict R56. Still on air → the face swaps to the corrected kind within its hold; finished → nothing airs, the score box and tables show the corrected total. Overrules the cricket plan round 14's "airs the new kind once" (Q12). | "apply rec" (2026-11-30) |
| R59 | **Match-screen mocks signed off** — groups 1–2 (`g12m30a1`, 78 frames) and group 3 (`g3m30b2`, 52 frames), with: (a) group 1's Result card scorer row comes onto the wire in G2 — consent-resolved scorer names + minute (the shoot-out taker's masking); (b) before the start the box shows 0–0 and the start time / NOT STARTED, as drawn; (c) a long result sentence moves its method to a second line, then falls back to team codes (a FIT rule in G6, no new field); (d) best-of-5 tennis uses the same layout with five set columns, no extra frame; (e) **chess shows no match timer** (R25 does not apply to chess: an elapsed 41:01 reads as a chess clock, R41); (f) end cards are centred; (g) no title banner after Result and no next fixture where no data exists; (h) codes as drawn (R49/R51). Amended 2026-12-03 (G10 F2): the Reconnecting A card is no longer drawn on the phone and browser hosts - a small stale marker beside the last panel replaces it there (R63); it stays on the compositor. | "All Group are ok, apply rec" (2026-11-30) |
| R60 | **A correction that opens a break which did not exist before airs it once** with one sponsor assignment — a new fact, not a re-air (Q13). | "apply rec" (2026-11-30) |
| R60a | *Orchestrator's reading of R60, not a separate owner ruling.* A correction that turns the event's break from minor into a MAJOR (carrom: a corrected board now closes the game, `board_end` → `game_end`) counts as a break that did not exist before: the major airs once with its own assignment (its sponsor id carries the new kind). A same-size kind change, AND a major→minor change, keep the root's frozen kind (one assignment, no new airing: the bigger break already aired at that moment). | — |
| R61 | **Sponsor airtime (web half) ships in two parts** (Q14): the SERVER half — the `capture-overlay-title.v1` contract, the migration, the phone proof route with the server-source guard, the credited view/`sponsor_live_window`, the report — as an EARLY standalone PR on main (it takes the next migration number; this plan's V565–V567 shift up); the page's `card-on/off` emitter as a task inside the overlay branch after T4. Phone half: root's session (capture PR #82). | "apply rec" (2026-11-30) |
| R62 | **Every overlay word is in the org's language** — the page's locale is the org's `default_locale` (the existing `?lang=` override stays, for a club broadcasting in another language). Every word a design, scene, card or slab draws — abbreviations (HT, FT, AET, PENS, END Q1, GWS, ACE…), labels, result sentences, Reconnecting lines — comes from the dictionary, in all 4 locales (en, es, fr, nl); never a literal in a design. A sweep renders every design × scene × locale and fails on any English dictionary value appearing in a non-English render, names/numbers/codes excepted; it reports its count (0 = fail). | "yes" (2026-11-30) |
| R63 | **Reconnecting lines (amends R28):** the overlay covers both the score and the stream, so two parallel lines: phone/browser hosts (video live, score stale) → **"Live score reconnecting…"**; compositor (camera/stream lost) → **"Live stream reconnecting…"**, replacing "Camera reconnecting, back shortly". All 4 locales (draft: es *Marcador en directo reconectando…* / *Directo reconectando…*; fr *Score en direct en reconnexion…* / *Direct en reconnexion…*; nl *Live score maakt opnieuw verbinding…* / *Livestream maakt opnieuw verbinding…*); the marketing FAQ quoting the old line follows (docs-follow-product). Amended 2026-12-03 (G10 F2, owner): the score line is carried by the stale marker on the phone and browser hosts, not by a Reconnecting card; the stream line stays on the compositor's card. | "apply rec, as we are not only doing score but also stream" (2026-11-30) |
| R64 | **Phone network drop → the Seazn match page's player shows "Live stream reconnecting…"** over the stalled video while Cloudflare reports the live input disconnected (today nothing tells viewers; the phone drew the overlay, Cloudflare holds the input ~180 s and adds no picture). Web only, 4 locales, a standalone small task outside the overlay plans. YouTube viewers keep YouTube's own buffering (a server-side slate would need the compositor — not done, owner: no compositor repo changes). | "apply rec" (2026-11-30) |
| R65 | **The old overlay (legacy bug) is deleted.** Every built-in sport draws its own approved design; the **generic** design is the fallback for an unknown sport key. Group 3's H7 makes generic the fallback; the last task to switch a sport off the legacy bug deletes `designs/legacy-bug/**`, its tests and gallery cells, and rewrites T1's "unknown key → legacy bug" row to "→ generic". A sweep proves no registry sport resolves to a missing design (count; 0 = fail). | "yes" (2026-11-30) |
| R66 | **Airtime privacy (b):** organisation members see sponsor proof stills in the sponsor hub; a DELETED sponsor's showings keep label and on-air time only, no picture, so the published "no longer shown to anyone" stays true and only "only" changes to name the organisation's members (airtime web plan OWNER-OWED 1, T7/T8). | "B" (2026-11-30) |
| R67 | **No pre-match sponsor nudge (T2 review m3):** the sponsor nudge stays scoped to in-play fixtures and active stream sessions. An OBS/browser overlay opened on a SCHEDULED fixture does not pick up a sponsor change until it is reloaded; organisers reload. Help (the streaming/OBS page, in the cricket plan's T9 help step) says so in one line. | "m3, leave to reload" (2026-11-30) |
| R68 | **Airtime credit is NOT capped at the hold (airtime T3 review I2):** a closed row credits `started_at → ended_at` as the page reports it (still bounded by the ±10 min clock check). The owner accepts the forgery risk (a leaked key can over-credit one row, up to ~20 min). The plan's leaked-key bound (R2-8) is corrected to say so, and the airtime PR body lists it under known risks. | "accept the forgery risk." (2026-11-30); re-confirmed "yes" after the bound was corrected to up to the whole live window per stream across requests (2026-11-30) |
| R69 | **Airtime T7 picks, both A:** (1) the showing's verdict is a TEXT LINE under the on-screen time (not a chip on the picture); (2) the organiser sees showings in an IN-HUB PANEL opened by a "Showings" link on each Overview row (`?tab=overview&showings=<sponsor>`, same period, Back link), reusing the report's showing card, with no new page. R66's deleted-sponsor state (label and time, no picture) applies in both. | "both A" (2026-11-30) |
| R70 | **Airtime privacy wording APPROVED** as drafted in airtime T9 (`legal/privacy` section 2, both entries, plus the section 8 phone-app bullet), amended only where R71 changes who sees pictures. | "all 5 qs yes" (2026-12-02) |
| R71 | **Proof pictures are shown in the hub only to members who can MANAGE sponsors.** Other members (viewers included) see the showings with label, time and verdict, but no picture, and no picture is signed for them. The privacy wording says "members who manage its sponsors (its owners and admins)": there is no separate sponsor-manager role; the code uses EDITOR_ROLES (owner, admin) ("can we say sponsor manager are admin or owner?", 2026-12-02). | "all 5 qs yes" (2026-12-02) |
| R72 | **No user email for this privacy change** (no real users yet). Privacy section 14 and Terms section 13 are softened to promise notice "by email or in the app" before significant changes take effect; the email itself is built when there are users. | "all 5 qs yes" (2026-12-02) |
| R73 | **An open (on-air) showing reads only "Still being counted"** until it closes, then its verdict (`OPEN_SHOWING_SAYS_VERDICT = false`). | "all 5 qs yes" (2026-12-02) |
| R74 | **Community (untiered) sponsors air as Partner chips at every break, majors included** (cricket T4 review I2). Kept; the help page `sponsors-hub` gets one line saying so. | "all 5 qs yes" (2026-12-02) |
| R75 | **Ship T4b early.** The cricket branch ships in TWO PRs: PR 1 = T1–T6b plus T4b (the score page sends card-on/card-off titles and airing reports, so the phone takes real proofs on stg), after a whole-branch review; PR 2 = T7, T7b, T8, T9. Each PR carries its own help/blog per docs-follow-product. Order: rebase onto main (#1339), finish T6b, T4b, whole-branch review, PR 1. | "apply rec" (2026-12-02) |
| R76 | **A title card at a MINOR break** (overs, wickets, drinks) draws in the gold banner's size and slot, **with the "TITLE SPONSOR" kicker**. The full-width title banner stays the MAJOR break's (innings break) alone. The title sponsor always reads as the title sponsor. Replaces T6b's unruled "draws as gold" call (T6b review I1). | "A" (2026-12-01) |
| R77 | The cricket scene plate keeps a real gap below the match tag. Its lip no longer abuts the tag (0–1.4 px after T6b); `.cx-sn` spacing gives a visible gap at every size. | "apply all recs" (2026-12-01) |
| R78 | The title lockup keeps R23's ellipsis for very long names (e.g. a 33-character name in capitals at the 0.75 floor). `LOCKUP_W` is not widened; picture space wins. | "apply all recs" (2026-12-01) |
| R79 | The lockup name at 26.4 px and the monogram at 18 px (the T6b implementer's sizes, `overlay-gallery.spec.ts:112-113`) are accepted as the design's. | "apply all recs" (2026-12-01) |
| R80 | `stream-auto-model.test.ts` runs, in PR CI, the fewest property runs that still reach every action and counter with the fixed seed, plus margin (measured, not guessed). The full 200 runs when stream code changes, or nightly with a rotating seed. Carried in the T4b round. | "yes, add it in T4b tasks" (2026-12-01) |
| R81 | **Marketing follows the overlay.**
PR 1:
- `marketing.json:551` becomes "Each sport has its own look on stream. Preview every state before you go live."
- The streaming chase demo drops its "Score style" bar/corner-bug toggle.
- `:539` "The scorebug follows" becomes "The score graphics follow".
- The sponsoring page says each showing is proven by a picture of the score graphics (road.3.p, lede, meta).
- The Stream panel hides the style picker when it offers one option (no lone "Corner bug" for cricket).
PR 2:
- Redraw the chase demo in the cricket design.
- Re-shoot `panel-m.webp` and `sponsor-report-m.webp` once the panel is final (T7).
- Cricket-design selling lines on the streaming and cricket pages.
All 4 locales. | "marketing item Ok" (2026-12-01) |
| R82 | **The Stream panel with ONE template** shows the state preview (scene toggle plus thumbnail) and no style choice, not nothing. That keeps the marketing line "Preview every state before you go live" true. Replaces R81's "hide the picker" (an R81-marketing deviation; the whole-branch review judged it sanctionable). | "accept both" (2026-12-01) |
| R83 | **Cricket over totals open no over break: kept (owner "B", 2026-12-01).** Found on stg: a match scored over by over (`cricket.innings.summary`, partial) aired no sponsor card, because the engine opens `over_end` only on a delivery (engine `cricket.ts:4858-4900`, Laws 17.1). The owner keeps that, noting that an over-by-over entry can also be a part over (3, 2 or 1 balls), so a summary is no reliable over-end signal. Clubs that want sponsor cards at over ends score ball by ball; the innings break still airs a card either way. Help says so (PR 2 docs). Not an engine change. |

Success: a cricket stream on YouTube that a viewer reads as TV cricket graphics, at any host (phone, compositor, OBS,
YoloBox), with no timed polling; and a structure where the next sport's design is one new module, not a fork.

## 2. Goals, non-goals, anti-goals

**Goals**
- G1. Cricket Default design matching the v4 mock (strip, moments, over card, cards, match tag, sponsor tiers).
- G2. A sport-free **overlay core** and a **sport design** seam, so each later sport is one new design module.
- G3. All ten other sports render today's bug as their Default, unchanged in look.
- G4. Retire the bar/bug choice end to end: picker UI, URL param effect, DB columns, OpenAPI.
- G5. Every host gets realtime updates and health signals through Stage A's live module; no timed reads.
- G6. Sponsor tier drives look and timing for EVERY sport (owner 2026-11-29: "Why, no old behaviours"); break-size
  styling (`SPONSOR_STYLE_BY_SIZE`) is removed; proof of play keeps working.

**Non-goals**
- Designs for any sport other than cricket (each is its own later brainstorm).
- A second design per sport, or a design picker. (The seam allows it later; nothing ships for it now.)
- Multi-camera. Parked; nothing here may block it (the core is per-fixture and host-agnostic, so it does not).
- The phone app, the compositor binary, the relay. This is the web page they load.

**Anti-goals (failure even if it "works")**
- A cricket design that is the old bar re-skinned — same generic model, same layout logic. (That is approach A, rejected.)
- Cutting animation for performance.
- A design module that fetches, times, or logs anything. Designs draw; the core decides.
- A gold banner on screen at the same time as the over card, at any point.
- Changing the overlay URL path (`/overlay/fixtures/[id]`). Old query params need no support (owner 2026-11-29: "no need to worry for fallback for old option , nobody is using or locked in prod, no customer yet in prod").

## 3. Constraints

- **Overlay contract** (Stage A design §7, capture repo branch `docs/phone-score-source`,
  `docs/superpowers/specs/2026-11-29-stage-a-phone-overlay-design.md`): 16:9, transparent, fills whatever 16:9 size
  the host gives; realtime with keepalives + silence timeout, one read on load and after each reconnect, never a read
  on a timer; health signals via `document.title` exactly `seazn-overlay:ready`, `seazn-overlay:alive:<n>` (≤10 s apart),
  `seazn-overlay:stale`, `seazn-overlay:fresh`; `host=phone` = no delay, sponsor cards shown but no proof-of-play row
  (Stage A owner 2026-11-29: "sponsors are shown but no airing proof is recorded"); no links, pop-ups, audio, autoplay
  or navigation; never log or print the URL key.
- **Stage A owns** today's page under `host=phone` and the live module until Stage A merges. This work starts after
  Stage A's web branch (`feat/stage-a-phone-overlay`) merges to main, or rebases onto it. Live module, all under
  `apps/web/src/components/overlay/live/` (interface stable, behaviour in review at 6bf3ab8adc):
  `overlay-health.ts` (pure `nextHealth`), `use-overlay-live.ts`
  (`useOverlayLive({fixtureId, overlayKey, host}, overrides?) → {data, health}`, sets `document.title` itself),
  `overlay-live-transport.ts`. `host` is typed `"phone"` only today; this work widens it.
  Reviewed behaviour (4440716654, e3515ef967): reads on every channel join (first and rejoin), on each `state_changed`
  message, and once on recovery (a heartbeat reply after `stale`, or before any data has landed); no read at mount; a
  failed recovery read retries once, then only a message or rejoin reads; `fresh` comes only from a read started after
  `stale`. **The realtime SDK's `onHeartbeat` is a setter with no removal on the shared "fixture" client** — the core
  and the compositor signals must never call it themselves; they take health from this module.
- **The compositor is owned by the seazn-hosted session** (owner 2026-11-24). Its signals
  (`components/overlay/use-compositor-signals.ts`, `SIGNAL_SPONSOR_START/END` in `lib/overlay-compositor.ts:159`) and
  its 5 s poll (`STREAM_POLL_MS`, `overlay-stage.tsx:194`) change here; that session must be told before the
  compositor-host task is built.
- Canvas is **1920×1080** (`.ovl-canvas`, `app/globals.css:1698`); the mock is drawn at 1280×720. Every mock px
  ×1.5 on the canvas: strip 144 px (mock 96), raised plate 31.5 px (mock 21).
- House rules: `docs/superpowers/RULES.md`, `docs/superpowers/TEST-STRATEGY.md` (anti-vacuity, expected values from
  the engine/rulebook, mutate each guard once, sequence tests), all user-facing strings in all 4 locale dictionaries,
  help/blog follow the product in the same PR (`.claude/skills/docs-follow-product/SKILL.md`), CI OpenAPI drift check,
  `apps/web/src/server/MODULARIZATION.md` for anything under `src/server` or any file over ~1500 lines.
- UI bar: the overlay canvas is a fixed 16:9 page (verified at canvas sizes 1920×1080, 1280×720, 640×360); the
  streaming settings screens the picker leaves are verified at 1280 / 768 / 320 with no horizontal scroll. `/admin`
  (overlay gallery) is 1280 only.

## 4. Today (what the change touches)

| Area | Where | Fact |
|---|---|---|
| Route | `apps/web/src/app/overlay/fixtures/[fixtureId]/page.tsx` | only overlay route; reads `template`/`style`, `lang`, `delay`, `sid`+`st`, `host`, `key`; 404 without `streaming.overlay` |
| Stage | `components/overlay/overlay-stage.tsx` (505 lines) | data hook + delay buffer, moment queue, sponsor plan/carousel, scenes, toss + end-of-over cards, brand badge, canvas scale, `Theme = template.component` |
| Data | `components/public-site/match-centre/use-live-fixture.ts` | polls 15 s / 60 s; compositor 5 s; realtime only with signed `?key=`; delay buffer drained every 1 s |
| Look choice | `components/overlay/template-registry.ts` | `TemplateId = "bar"\|"bug"`, `defaultTemplateFor` cricket→bar else bug; `OverlayTemplateDef {id, labelKey, sports, component, slabPlacement, sceneCardSafeArea, sponsorSlots, retired?}` |
| Stored choice | `fixture_stream_settings.overlay_template` (V462), `org_stream_defaults.overlay_template` (V558) | travels only as `?template=`/`?style=` |
| Picker | `components/v2/stream-template-picker.tsx`, mounted in `fixture-stream-panel/panel.tsx:206` and `stream-club-score.tsx:145` | |
| URL writers | `panel.tsx:176` (`?template=`), `server/usecases/capture-phone.ts:190` (`?style=`), `stream-sessions/job-facts.ts:78` (compositor) | |
| Model | `lib/overlay-model.ts` (generic, all 11 sports), `lib/overlay-cricket.ts` | cricket has striker/non-striker (runs, balls, on strike), bowler figures, `thisOver: BallGlyph[]` (runs, wide, noball, bye, legbye, penalty, wicket), chase need/balls left |
| Missing on the wire | `lib/overlay-cricket.ts:69-110 liveFromScorecard` | engine `CricketLive` has `partnership`, `lastWicket`, `crr`, `rrr`, `needRuns`, `ballsLeft`, `projected`; none projected to the overlay. No explicit innings-break state (`scorecard.live` is null between innings; closed state in `summary.detail.innings[].closed`) |
| Moments | `lib/overlay-moments.ts:389 MOMENT_RULES`, `moment-queue.ts`, `overlay-moment.tsx` | cricket SIX/FOUR/OUT; end-of-over card `overlay-end-of-over.tsx` (3 s hold, `END_OF_OVER_HOLD_MS`) |
| Sponsors | `lib/sponsor-plan.ts`, `server/sponsors/assign.ts`, `components/overlay/sponsor-card.tsx`, `lib/sponsor-tiers.ts` | style chosen by break **size** only (`SPONSOR_STYLE_BY_SIZE`: minor → lower_third 8 s, major → banner 15 s); tier only weights rotation (3/2/1/1); `momentId = ${seq}:sponsor.${breakKind}`; proof of play: `sponsor_assignments` + compositor `SIGNAL_SPONSOR_*` lines → `sponsor_airings` (V492) |
| Breaks | engine `src/sports/cricket/cricket.ts:4869` | cricket `over_end` = minor, `innings_break` = major; an event opening both yields only the major |
| Delay | `lib/overlay-delay.ts resolveDelayMs` | URL up to 300 000 ms; DB 0–30 000 |
| Fonts/CSS | `app/globals.css:1698–` | all overlay CSS in globals; Barlow Condensed already loaded (`lib/fonts.ts`) |
| Gallery | `app/admin/overlay-gallery/` | template × sport × scene × state matrix |
| Tests | `e2e/stream-overlay.spec.ts`, `overlay-compositor.spec.ts`, `overlay-gallery.spec.ts`, `sponsors-edge-cases.spec.ts`, `walkthrough/sponsor-stream-matrix.spec.ts` + more; ~66 unit files under `components/overlay/__tests__`, `server/overlay/__tests__`, `lib/__tests__/overlay-*`; smoke `scripts/smoke/suites/streamOverlay.ts` | |

## 5. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Add cricket as a third template inside today's stage | Smallest change; but the stage is built around bar/bug slab placement and one generic model, so cricket's own timing (over card → sponsor), data (batters, bowler, this over, partnership) and animation get forced through it, and every next sport repeats that | Rejected: rebuilds the "generic" problem |
| **B** | **Sport-free core + one design module per sport, chosen by a sport lookup; same URL** | Bigger refactor of the stage; sponsor proof-of-play ids must survive it | **Chosen (owner, R12)** |
| C | A separate page/route per sport | Full freedom; but realtime, sponsor and moment logic copied 11×, and every saved overlay URL breaks | Rejected |

## 6. Design

### 6.1 Shape

```
/overlay/fixtures/[id]  (page.tsx — unchanged URL; reads params, access door, initial read)
   └─ OverlayCore  (sport-free)
        ├─ live:      useOverlayLive (Stage A)  → data + health (title)      [all hosts]
        ├─ delay:     snapshot buffer (non-phone hosts only)
        ├─ timeline:  moment queue + break sequencer + sponsor plan → "what is on air now"
        ├─ host:      compositor signal lines (host=compositor only)
        ├─ canvas:    1920×1080 transparent, scale-to-fit, reduced-motion flag
        └─ design = designFor(sportKey)
             └─ <design.Component frame={OverlayFrame} />   (draws only)
```

### 6.2 The design seam (the module every later sport adds)

```ts
// components/overlay/designs/types.ts
export interface SportDesign {
  id: "default";                      // one design per sport for now (R3)
  sports: readonly SportKey[];         // which sports this design serves
  Component: (p: { frame: OverlayFrame }) => ReactNode;
  /** Card sequencing the core enforces for this design (6.4). */
  breakOrder: readonly BreakItemKind[];   // e.g. ["over-card", "sponsor"]
}
export function designFor(sportKey: SportKey): SportDesign;   // a lookup table, never an if-chain
```

`OverlayFrame` is everything the design may draw, already decided by the core — it never fetches, times, delays,
queues or logs:

```ts
interface OverlayFrame {
  sportKey: SportKey;
  live: OverlayLiveData;                 // presented (post-delay) snapshot
  scene: Scene;                          // live | starting | reconnecting | final (existing overlay-scenes)
  onAir: OnAirItem | null;               // the ONE break item now showing: moment | over-card | match-tag | sponsor
  matchTag: { text: string; visible: boolean };
  titleSponsor: SponsorCard | null;      // the permanent lockup (R10), null when no title sponsor
  phase: "enter" | "hold" | "exit";      // of onAir, for CSS
  reducedMotion: boolean;
  dict: OverlayDict;
}
```

Two designs from day one, so the seam has two real adapters:
- `designs/cricket/` — the new Broadcast strip (6.3).
- `designs/legacy-bug/` — today's `OverlayBug` wrapped as the Default for football, boardgame, carrom, generic,
  volleyball, badminton, tabletennis, tennis, icehockey, hockey (R4) until each sport's own design lands. Its score look
  is unchanged, but its sponsors follow the tiers like every design (it gains the title lockup and the partner chip).

`OverlayBar` and the `bar` template are deleted (its only default user was cricket). `template-registry.ts` is
replaced by the design lookup; `resolveTemplate`/`templateParam` go. The page stops reading `?template=` and `?style=`; no
fallback or alias is kept (owner: no customer in prod yet).

### 6.3 Cricket Default — "Broadcast strip"

Visual source of truth: mock v4, option A. Sizes below are canvas px (1920×1080) = mock ×1.5.

- **Strip**: full width, flush on the bottom edge, 144 px tall + 31.5 px raised centre plate; background full-bleed,
  text inside a 48 px side / 36 px bottom inset. Left: two batters, striker marked with a lime pointer, runs (balls).
  Centre plate: team chip flush to the plate's left edge, score `146-4`, overs pill flush to its right edge, chase
  line below (`NEED 34 FROM 22 · RRR 9.27`, or `CRR 7.40` when batting first). Right: bowler + figures, this over's
  ball chips (`1 4 wd • W 6`; dot = •, W red, 4 lime, 6 orange, wd/nb outlined chips — extras add chips, so an over
  can show more than six). Side panels stretch to the plate; v4's alignment rules are binding (chips flush to plate
  edges, dividers against the plate).
- **Moments** (FOUR, SIX, WICKET): the spike's animations (ball race to rope; arc + spark burst; stumps, bails, out
  batter line) rebuilt as CSS, banner rising from the strip. Transforms and opacity only. Driven by the existing
  `MOMENT_RULES` cricket rules.
- **Over card** (R7): after the over's last legal ball. OVER n · runs; ball chips; bowler figures after the over;
  score; chase line; partnership. Hold 5 s. Replaces today's `overlay-end-of-over.tsx` for cricket.
- **Match tag** (R9): top-left, hidden by default; shows with the over card, for 6 s on page load, and at the innings
  break. Text from the competition/stage label and the two side codes.
- **Batter card**: rises from the strip for a new batter (fours, sixes, strike rate, partnership).
- **Innings break**: innings summary card + match tag + title sponsor banner (6.5).
- **SEAZN LIVE** (R8): top-right, no panel, text-shadow for legibility, thin lime rule.
- **Toss / upcoming / result / reconnecting** scenes: the cricket design draws its own versions in the same visual
  language (builder: reuse the scene decisions from `overlay-scenes.ts`; only the drawing changes).
- **Animation**: CSS keyframes, transforms + opacity; `prefers-reduced-motion` freezes to the hold state, never removes
  content. No animation is cut for heat (owner).

### 6.3a Match screens on every host (R13)

Today the scenes (`components/overlay/overlay-scenes.ts`: starting, reconnecting, final) appear only on the compositor,
because they are driven by the compositor's programme phase (`sceneFor(phase, slate)`, `overlay-scene.tsx:47`). The
slates (Upcoming, Result) and the toss card already show everywhere. The core derives a phase for EVERY host:

| Phase | Compositor | Phone, OBS, YoloBox (`browser`) |
|---|---|---|
| starting | programme phase `waiting` (today) | fixture not yet live (scheduled / warming) |
| live | `live` / `frozen` | fixture live |
| reconnecting | programme phase `reconnecting` | live module health `stale` while the fixture is live |
| final | programme phase `final` | fixture ended, after the Result slate's hold |

`sceneFor` keeps its shape and takes the derived phase; the sponsor carousel scenes (`SPONSOR_CAROUSEL_SCENES`) follow
on every host. The phone removes the score after 60 s stale (contract), so a phone viewer sees Reconnecting for at most
that long — that is the phone's rule, not changed here. Designs draw each screen (cricket mock round in progress:
`~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/`).

### 6.4 Break timeline (the core)

One sequencer per page decides `onAir`. For cricket (`breakOrder: ["over-card", "sponsor"]`):

```
over_end  →  over card + match tag (5 s)  →  sponsor for that break (tier look, 6.5)  →  steady
wicket    →  WICKET moment  →  (if it also ended the over) over card  →  sponsor
innings   →  innings card + match tag  →  title banner
FOUR/SIX  →  moment (never interrupts a showing over card; queues behind it)
```

Invariant, enforced in the core and tested: **at most one break item on air** — the over card and a sponsor card are
never visible together (R11). A sponsor airing whose break is still showing its over card waits; it never shortens the
over card.

### 6.5 Sponsors by tier (R10, R11)

For every design and every sport (no break-size styling remains):

| Tier | Look | Where it airs (owner "Ok", 2026-11-29) |
|---|---|---|
| title | permanent lockup ("presented by" + plate + name) | always on, while a title sponsor is assigned |
| title | banner | first claim on every major break (innings break; a sport's half-time/period end); also in the minor-break rotation |
| gold | banner | minor-break rotation (end of over), after the break card; major breaks when no title sponsor |
| silver | lower third | same as gold |
| partner | chip (new style); ONE partner per break (owner 2026-11-29: "one partner per break") | same as gold |

Rotation at minor breaks: every tier, weighted round robin 3/2/1/1 (`lib/sponsor-tiers.ts`), each in its own look.
Pacing (`NORMAL_MINOR_EVERY`, `SPONSOR_COOLDOWN_MS`, `SPONSOR_STALE_MS`) unchanged.

- Rotation stays the weighted round robin (3/2/1/1, `lib/sponsor-tiers.ts`). Holds stay by break size (minor 8 s,
  major 15 s) — my call; the mock's 5 s was illustrative.
- `SponsorStyle` gains `chip`; the planner picks `style` from tier only. `SPONSOR_STYLE_BY_SIZE` is deleted (break
  size still sets the hold and which breaks a title banner may take).
- Proof of play is unchanged: each airing keeps its `momentId` and `sponsor_assignments` row; the compositor's
  `SIGNAL_SPONSOR_START/END` lines fire at the airing's real on-air start/end (now after the over card).
  `host=phone`: cards show and the phone's read DOES write `sponsor_assignments`, so rotation advances on phone streams
  (Stage A `567b69b752`; `mint-only`/`sponsorWritesOf` are gone — F18). Airtime (`sponsor_airings`) is still written by
  the compositor only.
- The title lockup is not an airing and writes nothing (my call — see 9, Q1).

### 6.6 Data the cricket design needs that the wire lacks

Project from the engine's `CricketLive` through `liveFromScorecard` (`lib/overlay-cricket.ts`): `partnership`
(runs, balls), `crr`, `rrr`, `needRuns`, `ballsLeft`. Add an explicit **innings-break** flag to the overlay data
(derived server-side from the closed innings + no live innings), so the design never infers it. Expected values in
tests come from the engine's own scorecard, never re-derived in the test.

### 6.7 Live data and health on every host (G5)

The core uses Stage A's `useOverlayLive` for **every** host, widening `host` to
`"phone" | "compositor" | "browser"` (`browser` = OBS, YoloBox, any other). `useLiveFixture`'s polling is no longer
used by the overlay page.
- Title health strings on every host (OBS/YoloBox ignore them; harmless).
- `host=compositor` additionally keeps its console signal lines (`use-compositor-signals.ts`), fed from the same health
  state — if `use-compositor-signals.ts` registers its own `onHeartbeat`, that moves into the live module's health. Its 5 s poll goes. **Tell the seazn-hosted session before this task is built.**
- Delay: non-phone hosts keep the snapshot buffer (`resolveDelayMs`), now fed by realtime arrivals instead of polls.
  The 1 s drain timer stays (it presents already-received data; it is not a read).
- A URL without a valid `?key=`: realtime needs the signed key today (`page.tsx:148-174`). See 9, Q2.

### 6.8 Retiring bar/bug (G4)

- **Superseded by R26/R27 (2026-11-30).** `stream-template-picker.tsx` is replaced by an Overlay preview card on the
  OBS overlay tab and the club Streaming page only (not the Phone tab); the Score timing control goes (R27).
- Migration: drop `fixture_stream_settings.overlay_template` and `org_stream_defaults.overlay_template` (greenfield
  stance, `RULES.md`); remove from use cases, API route schemas and OpenAPI (CI drift check). Loud in the PR body.
- URL writers stop writing `?template=`/`?style=` (`panel.tsx:176`, `capture-phone.ts:190` — the latter is Stage A's file;
  coordinate, or leave it since the page no longer reads the param).
- Admin overlay gallery becomes design × sport × scene × state; staff-only, 1280.
- Help/blog: streaming help pages that describe "Score style" bar/bug change in the same PR
  (`docs-follow-product`).

### 6.9 Strings

New overlay strings in all 4 locale dictionaries: END OF OVER, NEED {n} FROM {b}, RRR, CRR, P'SHIP, PRESENTED BY,
AT THE CREASE, FOURS, SIXES, STRIKE RATE, TARGET, INNINGS BREAK, FOUR, SIX, WICKET (existing keys reused where they
exist). New keys need the gen-keys regen.

## 7. Testing (owed, per TEST-STRATEGY)

- **Unit**: design lookup covers all 11 engine sports and reports the count (zero = fail); cricket design rendered from
  fixed `OverlayFrame`s (steady, each moment, over card, batter card, innings break, each tier); sequencer: over card
  and sponsor never co-on-air across sequences (over end, wicket ending an over, FOUR then over end, two breaks
  back-to-back, a page opened mid-break, after reconnect); planner: tier → style for all four tiers on a cricket AND a
  non-cricket fixture (no break-size styling left), `chip` for partner; projection: partnership/crr/rrr/innings-break against the engine's scorecard.
  Mutate the sequencer guard and the tier mapping once each.
- **Seam proof (inert-seam class)**: drive a real scored cricket fixture through the real page and assert the
  strip's values, an over card, then a sponsor airing with its `sponsor_assignments` row — not fixtures on both ends.
- **E2E**: update `stream-overlay.spec.ts`, `overlay-compositor.spec.ts`, `overlay-gallery.spec.ts`,
  `sponsors-edge-cases.spec.ts`, `walkthrough/sponsor-stream-matrix.spec.ts`; settings screens without the picker at
  1280/768/320.
- **Smoke**: `scripts/smoke/suites/streamOverlay.ts` for a cricket and a non-cricket fixture.
- **Regression**: a football overlay renders the bug unchanged (visual compare to today).
- **Visual**: canvas screenshots at 1920×1080, 1280×720, 640×360 against mock v4; images exist and differ per state.

## 8. Left to the builder

File layout under `components/overlay/` beyond the seam names above; how `overlay-stage.tsx` is split (verbatim moves
first, behaviour after, per MODULARIZATION.md); CSS location (a per-design CSS file vs `globals.css` sections); the
cricket scene cards' exact drawing within the mock's language; match-tag text source; migration number.

## 8a. Calls made after the builder check (mine; owner may override)

- **C1. Where `style` is decided.** From the tier alone, for every sport (owner: no old behaviours), so the server
  planner needs no per-sport input. `chip` rows store a hold like any other style (minor 8 s / major 15 s). The `style`
  CHECK is widened on BOTH `sponsor_assignments` and `sponsor_airings`
  (`db/migration/deltas/V492__sponsor_rotation.sql:101`, `:137`); every reader of `style` (proof of play, reports) is
  swept for the new value.
- **C2. The third copy of the template.** `stream_sessions.theme_id` (written from the two `overlay_template` columns at
  `server/usecases/stream-sessions/start.ts:535`, resolved in `job-facts.ts:6,79` into the compositor URL's
  `template=`; `stream-codes.ts:480-595` incl. `isPickableTemplate`) goes too, in the same wave — no customers, so no
  compatibility. The compositor URL stops carrying `template=`. Tell the seazn-hosted session (compositor owner).
- **C3. Sequencing details.** Every event queues; nothing preempts a showing over card (a wicket that does not end the
  over queues behind it like a FOUR). The over card hold is a new constant `OVER_CARD_HOLD_MS = 5000`; today's
  `END_OF_OVER_HOLD_MS` (3 s) stays for the legacy bug. The sequencer runs on PRESENTED (post-delay) data, so
  proof-of-play times and the compositor's `SIGNAL_SPONSOR_*` lines follow the delayed on-air time. A sponsor's
  staleness window (`SPONSOR_STALE_MS`, 20 s) is measured from when its slot opens (the over card leaving), not from the
  break; the other pacing rules (`NORMAL_MINOR_EVERY`, `SPONSOR_COOLDOWN_MS`) are unchanged.
- **C4. Realtime grants without `?key=`.** URLs the product generates for OBS/YoloBox carry the signed key (panel,
  `page.tsx:135-140`). The relay/compositor door (`sid`+`st`) carries no key: the relay access becomes a realtime grant
  the same way the key is (the token route accepts verified relay access), so the compositor loses its 5 s poll without
  losing updates. A hand-typed keyless URL subscribes if the org has the `realtime` entitlement; otherwise it draws the
  score from its one read and reports `stale` — it keeps drawing the score, it does not switch to the reconnecting scene.
- **C5. Stage A.** Not merged yet (`components/overlay/live/` is absent on main). This wave's first task starts from main
  after `feat/stage-a-phone-overlay` merges; widening `host` and letting the live module's data feed the delay buffer
  are changes to that module, made here after the merge, interface kept. `capture-phone.ts:190`'s `?style=` writer is
  removed here after the merge (the page no longer reads it either way).

## 9. Owner answers to the open questions (2026-11-29, "Ok")

- **Q1. Title lockup in sponsor reports:** not counted now; reports show airings only. On-screen time can be added later
  if title sponsors ask.
- **Q2. Who airs at each break:** as the §6.5 table.
- Keyless URLs: settled as call C4.
- Status: design complete; owner asked for the plan ("design and write a plan").

## 10. Corrections found while pinning the plan (2026-11-29)

The plan (`docs/superpowers/plans/2026-11-29-per-sport-overlay.md`) pinned the tree and found these; the plan is the
authority where they differ from the sections above.
- C2's table is `fixture_stream_sessions.theme_id` (`V410__stream_sessions.sql:109,119`), not `stream_sessions`;
  `isPickableTemplate` lives in `lib/stream-settings.ts:47`. `themeId` is REQUIRED in the compositor contract
  `relay-job.v1.json:38,168` — sent as `null` until the seazn-hosted session agrees to drop it.
- The compositor contract allows sponsor styles `lower_third|banner` only (`relay-job.v1.json:511-516`,
  `streaming.ts:604`), and `server/sponsors/airings.ts:213-225` assumes style maps 1:1 to break size — both change in
  T4 (cross-repo; seazn-hosted session).
- §6.3a "after the Result slate's hold": no hold exists today; the plan adds `RESULT_TO_FINAL_MS` = 60 s (owner: "60s ok").
- §6.3a vs C4: a page that never joined realtime shows the score, never Reconnecting; Reconnecting needs a joined
  channel that went stale.
- §6.6 also needs fours, sixes, strike rate and target on the wire (batter card); T5 adds them.
- `use-compositor-signals.ts` does not register `onHeartbeat`; its score-stale line moves from 10 s to the module's
  20 s stale.
- `scrubScoreUrl` already masks `st=` on every path; T2 adds a pin test only.
- The picker also holds the scene-preview toggle (`stream-template-picker.tsx:193`); it goes with the picker.
- Size-based sponsor copy to rewrite: `on-stream-tab.tsx:169-170`, `content/help/sharing/sponsors-hub.md:21`.
- Match screens (mock `~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/v2.html`): **postponed is NOT a fixture
  status** (`lib/fixture-status.ts:9-18`, V432 check; only a hub wire word) — no Postponed screen; **cancelled** is
  (`fixture-status.ts:16`) and shows "MATCH CANCELLED" with no countdown and no carousel. Cricket no-result
  (`cricket.ts:1279`, in `applyAbandon`) shows `matchCentre.result.no_result` on the Result/Final card instead of today's
  "MATCH ENDED". New copy (4 locales): "Match not finished", "STARTING SHORTLY", "Scheduled {time}". The countdown needs
  the raw `scheduled_at` on the overlay wire (T5). Per R13 every screen shows on every host (the mock's "compositor only"
  captions describe today, not the target).
- **F13.** Tennis live points, deuce/advantage and tiebreak points are already on the overlay wire in `summary.detail`, and
  `lib/score/levels.ts:83` reads them; no new field is owed, the design only has to read them.
- **F14.** The engine never names badminton's serving player (no pair-order server), so the overlay shows the serving
  side only. Table tennis doubles and beach volleyball do name the player.
- **F15.** Mid-stream sponsor roster changes reached an open overlay only through the poll this work removes; the sponsor
  plan is computed per read outside the fold cache (`server/overlay/load.ts:78-79,325`) and no sponsor write published a
  fixture message. Ruled R29 (nudge on roster writes); plan T2 Step 5a.
- **F16.** There is no 8 s delay; the default is `overlayDelayDefaultMs(court)` (3.1 s composed, 0 s court). R27 corrected.
- **F17.** At Stage A HEAD the Phone tab already renders neither the picker nor Score timing
  (`SCORE_CHOICE_OFFERED = false`, `lib/stream-settings.ts:36`; `phone-tab-body.tsx:576-580` shows `stream-phone-note`),
  so R26's "no preview on the Phone tab" removes a dark mount, not a visible control.

- **F18.** At Stage A `567b69b752` the phone's read writes `sponsor_assignments`; `mint-only` and `sponsorWritesOf` are
  gone. §6 proof-of-play line corrected; airings stay compositor-only.

## 11. Groups 1 and 2 — football, hockey, ice hockey; tennis, badminton, table tennis, volleyball (2026-11-30)

Moved from the groups plan (`docs/superpowers/plans/2026-11-30-per-sport-overlay-groups-1-2.md`, round 2 `132d042d7b`).

**11.1 Carried rulings.** R15, R19, R18, R20–R25, R28 and R33–R40 apply as written; R16's per-screen options apply to
both groups pending the G0 sign-off.

**11.2 Seam additions.** `BREAK_ITEM_KINDS` gains `break-card`; `SportDesign` gains `breakCards` (the engine break
kinds this sport airs a card for) and `clock` (`"up" | "down"`); `OverlayFrame.clock` carries the ticking label and
the reading in seconds (suspension and power-play timers count against the later of it and the fold's stamp, as the
pad's `boxOf` does, `components/v2/scorepad/v3/skins/period-shared.ts:544-552`, `:587-627`). The `draws` contract
becomes: ⊇ {`moment`, `sponsor`}; `toss` iff the design airs a sport with a toss arm in `overlayTossOf`
(`lib/overlay-toss.ts:57-66`); `over-card` and `innings-card` iff the design draws them (amends cricket T1's "contains
moment, toss, over-card, sponsor").

**11.3 Group 1 data on the wire.** `intermission` (the open interval: kind, the phase it closed, the phase next —
football, hockey and ice hockey only; set by a phase-changing break on a ledger that runs a clock; cleared by a
running clock, a play event or the next break, never by a Pause or a Correct), `shootout` (attempts per side, every
kick in order with consent-resolved `{name, masked}` taker and keeper, the next side, `null` once decided),
`footballCards` (the engine's colours per side, zeros before the first card), `penaltyMinutes` (PIM per side),
`periodPlan` (the module's play periods in order), `clockAsOf` (the fold's latest stamp, for timers), `decidedSeq`,
`OverlaySide.masked`, and per event: `derived.minute` (R33; R39 field hockey), `derived.periodTime` (R39 ice hockey),
`derived.suspensionMinutes`, `derived.breaksOpened` (every sport that declares breaks),
`payload.reason`/`outcome`/`setPiece`/`scored`. R38: the person keys of `summary.detail` — `person`, `goalkeeper`,
`servedBy` and `assists` in `suspensions`, `discipline`, `goalLog` and `shots`, and `escalate` whole — never reach the
overlay wire. Tennis too: `persons`, `sanctions[].person` (set-based, P22) and `interruptions[].person`. The strip is a
table keyed by sport (groups plan G2), whose sweep fails on a sport with no row; G2 owns the one recursive `PersonPath`
member (`{ list, each: PersonPath }`), which group 3 reuses for carrom's nested board persons.

**11.4 Natural breaks per sport** — kinds and sizes are the engine's (`naturalBreaks` declarations); the card column
is this design's choice; the sponsor column follows §6.5 by SIZE.

| Sport | Kind (size) — engine pin | Break card | Clock cell during it | Sponsor after the card |
|---|---|---|---|---|
| Football | `half_time` (major), `period_end` (major), `shootout_break` (major), `after_goal` (minor) — `football.ts:3565-3591` | all but `after_goal` | halves: `HT`, `FT`, `ET HT`, `AET`; quarters (`cfg.halves === 4`, `H1` is quarter 1, `:506-510`): `END Q1`, `HT`, `END Q3`, `FT` | major: title (R21); minor: rotation after the GOAL slab |
| Hockey | `quarter_end` (major), `half_time` (after Q2, major), `shootout_break` (major), `after_goal` (minor) — `hockey.ts:274-277`, rule `period/kernel.ts:3290-3318` | all but `after_goal` | `END Q1`, `HT`, `END Q3`, `FT` | same |
| Ice hockey | `period_end`, `shootout_break` (major), `after_goal` (minor); no `half_time` — `icehockey.ts:313-316` | all but `after_goal` | `END 1ST`, `END 2ND`, `END OT` (ordinals, I7) | same |
| Tennis | `changeover` (minor), `set_end` (major) — `tennis.ts:165-172` | both | — (no game clock) | changeover: rotation; set end: title |
| Badminton | `interval` (minor), `game_end` (major) — `badminton.ts:111-114`, rule `setbased/kernel.ts:3094-3120` | both | — | same by size |
| Table tennis | `timeout` (minor), `game_end` (major) — `tabletennis.ts:130-132` | both | — | same by size |
| Volleyball | `timeout` (minor), `set_end` (major) — `volleyball.ts:199-201` | both | — | same by size |

Nothing opens when the event ends the match (both rules); one event opens at most one major (the engine rules pinned
above; a football whistle scores no goal, so it never opens `after_goal` beside it). In a shoot-out the clock cell
reads the sport's shoot-out label (`PENS`; hockey `SO`, ice hockey `GWS` — the engine presets' `shootoutLabel`,
`hockey.ts:249`, `icehockey.ts:274`).

**11.5 Moments.** Existing and kept: goal (+ own goal, penalty goal), card/suspension, ACE, SET/GAME n, BREAK/SET/GAME/
MATCH POINT. New: football open-play penalty (scored is the GOAL slab, C8; saved/missed/post), shoot-out kick/attempt
(scored / no goal), hockey penalty corner and stroke, ice hockey penalty shot (each with its outcome, `scored`
included), the power-play/suspension timer (a state, not a moment; "OFF FOR THE MATCH" for a permanent class), MATCH
WON (both groups, on a decision reached by a sport event, C9), and the break card. Event times per R33/R39.

**11.6 Names (R37, R49, R51).** Box: a side's name when it fits `BOX_NAME_MAX_CHARS` (8), else its code — a singles
first-name code (`ARU`), a pair `O/P`, a masked side its masked form (by `OverlaySide.masked`); the same label on the
overlay, match centre and hub (groups plan G2b). C5 is overruled. Slabs, cards,
tag, banner, tiles: a team's full name; a singles side initial + surname; a pair each partner so; a masked name whole,
by the `masked` flag. Persons inside a side: initial + surname (R22). FIT throughout.

**11.7 Match screens per group.** Starting soon, Toss (tennis only), Result, Stream ended (decided / undecided /
abandoned), Reconnecting (two lines, R28) — per sport, at 1920, owner-signed before build (G0 → G6).

**11.8 Undo (R40).** Everything the overlay draws from an event reverses when the event is undone, amended or voided.
State — score, columns, server, deuce/AD, tiebreak, interval, card counts, PIM, shoot-out dots, timers, MATCH WON and
Result — re-derives from the void-resolved fold. A moment or break card keyed on the event's seq is dropped if
queued, pulled if on air, and never replayed after it rode out; a re-recorded event is a new seq and airs once. An
unaired sponsor assignment of an undone break is deleted; an aired one stays, is counted once, and is marked cut
short when pulled. A clock Pause or Correct is not an undo of the interval.

**11.9 Ruling map.** Groups plan Q1 → R33, Q2 → R34, Q3 → R35, Q4 → R36, Q5 (C5) → R37, Q6 (P12) → R38, review I6 →
R39; R40 is new.

## 12. Group 3 — chess, carrom, generic (2026-11-30)

Moved from the group 3 plan (`docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.md`, round 2 `cc6ed223e4`).

**12.1 Carried rulings.** R18, R20–R25, R28, R30, R32, R37, R38, R40 and R41–R51 apply as written; R16's per-screen
options apply pending the H0 sign-off.

**12.2 Seam additions.** `SportDesign.outcomeMoments` (`"matchWon" | "matchDrawn"`: the outcome slabs the core stages
for the design — carrom and generic both, chess none) and the `matchDrawnMoment` producer, G3's `matchWonMoment`
contract for a draw: keyed on `decidedSeq` above the mount baseline, the deciding event a sport event, so a shared
abandon, a forfeit and a double walkover never air DRAW. No frame field carries a clock (R41).

**12.3 Data on the wire.** Chess: `chess {variant, control, controlKey}` from the cfg (the time CONTROL as a label, never a clock — R41/R47); the `boardgame.result` payload
`side`, `method`, `outcome` (`win` / `draw`, the engine's `decideResult`); per event `derived.resultHeadline` (the
engine's score text after a result); `detail.colorOfHome`, `board`, `method` and `tiebreak`, already on the wire, now
read. Carrom: `carrom {gameTo, maxBoards, bestOf}`; the `carrom.board.summary` payload `side` and the consented queen
coverer's name; the `carrom.game.adjust` payload `side`, `delta`, `reason`, `offender`, `person`; per event
`derived.carromBoard` and `derived.carromGame` (with the games tally); `detail.games`, `breaker` and `firstBreak` now
read. Generic: the `generic.score` payload `side`, `points` (signed), `person`. R38: chess `detail.players` and
`detail.winnerPerson`, and carrom `breakerPerson`, `queenPerson` and `penalties[].person`, never reach the overlay wire
(G2's `stripPersonIds`, extended).

**12.4 Natural breaks** — kinds and sizes are the engine's; carrom's are always on, with no setting (R48).

| Sport | Kind (size) | Opens when | Break card | Sponsor after the card |
|---|---|---|---|---|
| Carrom | `board_end` (minor) | a board is banked and its game stays open | K13: board result, game score, "BREAKS NEXT" side | rotation, as the frequency dial allows: `busy` every board end, `normal` every 3rd minor, `light` none |
| Carrom | `game_end` (major) | a game closes (board, adjustment, or a drawn game under `tieBoard: "draw"`) with the match open | K14: games so far, "TO PLAY GAME n" | title (R21), under every dial |
| Chess, generic | none | — | — | scene carousel only |

Nothing opens on the event that ends the match. One event opens at most the major.

**12.5 Moments.** Chess: the method slab on a decisive result (the engine's score text without a method), DRAW + method
on a draw, including one sent to a tie-break (R46); none for a tie-break decision or a forfeit. Carrom: BOARD n
(+points, the queen marked), FOUL / COINS DUE (offender, signed delta; none for `other`, R45; only when the same event closes no game), GAME n WON with the games
tally, MATCH WON / DRAW. Generic: SCORE +n (positive presses only), MATCH WON / DRAW. One end slab per decided match.

**12.6 Names.** The box shows the name whole when it is ≤ 8 characters, otherwise the short code (R37 as amended by R49/R51; shared `BOX_NAME_MAX_CHARS`). Singles slabs: initial + surname (R44); persons inside a side
likewise (R22). Tag and Result title: full names, FIT.

**12.7 Match screens.** Starting soon, Toss (carrom: "{side} breaks first", produced by the groups plan's sport-generic toss producer, G1), Result, Stream ended (decided / undecided /
abandoned), Reconnecting — per sport, owner-signed before build (H0 → H11).

**12.8 No chess clock (R41).** Chess draws no clock, online or over the board; the header carries the time control as a
static label, "RAPID 15+10" (R47).

**12.9 Undo (R40).** Everything in 12.3–12.5 reverses on a take back, a void, or a Correct where the pad offers one (a
partial row: a chess method, a carrom breaker / queen coverer, a generic scorer); changing a recorded value
is a take back and a re-record. A queued slab is dropped, an on-air one pulled, a finished one never replayed (window
re-entry included, by the cricket plan's retract guard), and a redo airs once. An undone carrom break's sponsor
assignment is deleted unless an airing was recorded for it — airtime is recorded on the compositor host only; a
recorded airing stays, is counted once, and is marked cut short when pulled. BOARD n is POSITION-keyed by its ordinal in the match (`${ordinal}:board`, R52): a Correct of breaker or queen coverer after it finished updates silently and never re-airs.

**12.10 Ruling map.** Group 3 Q1 → R42, Q2 → R41 (H10 dropped), Q3 → R43, Q4 → R44, Q5 → R45, Q6 → R46, Q7 → R47,
Q8 → R48 (see P22); R49 and R50 inherited. Q9 → R52.