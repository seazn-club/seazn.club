# Hall TV slideshow: the channel

Status: APPROVED by owner 2026-12-08. Nothing is built.
Follows: `2026-12-06-hall-tv-court-screens-and-slideshow-design.md` (court board and wall, shipped in #1374, #1375, #1378). Its section 6d notes are carried in here.
Mocks (layout and mood; colour comes from the sport palette): `~/seazn-artifacts/2026-12-06_hall-tv-slideshow/index.html`.

## 1. Intent

The unattended screen for a hall TV or a stream. It rotates what is happening in a competition inside a frame that never moves, in the same look as the court screens. Today's slideshow works but looks like a web page turned sideways; this replaces it.

## 2. Goals, non-goals, anti-goals

Goals
- One channel per competition: table, up next, bracket, latest results, live match.
- Same tokens, type and sport palette as the court screens.
- A short link a TV opens without signing in.
- It looks right with several live matches, with nothing to show yet, and after the last match.

Non-goals
- No per-scene timing settings in this version.
- No QR of any kind on the slideshow.
- No phone layout. TV screens are 1280 wide and up. (Owner, 2026-12-13: the kiosk phone card is removed from every address; a phone that opens one is shown the TV screen, scaled to fit, with no card and no "Show the board anyway".)
- No new scoring, standings or bracket logic.

Anti-goals (failure even if it works)
- Two slideshows to maintain.
- Anything running off the screen, a score drawn as one long string, or an unreadably small name at 1280x720.
- A scoring link or code reaching this screen.

## 3. Owner decisions (2026-12-08, "apply rec")

1. The new channel **replaces** today's slideshow, signed-in and public. Existing addresses keep working and show the new screen.
2. **One short link per competition**; the organiser ticks which divisions it shows (all by default).
3. **Fixed timing**: 9 s a scene, 10 s a live match. Settings later if asked for.
4. **Free on every plan**, with the court screens' refresh rules.

## 4. Approaches considered

- A. Restyle `components/v2/slideshow.tsx` in place. Least work, but it keeps a client built around a flat slide list, with no frame, no rail and no shared TV look.
- **B. Build the channel on the court screens' base and swap it in at the existing addresses (chosen).** Frame plus draw-only scenes, reusing the TV tokens, the sport palette and the data the slideshow already builds. More work once; one look and one set of rules afterwards.
- C. Ship the new channel only at `/tv/<code>` and leave the old slideshow. Fastest to ship, rejected by decision 1.

## 5. What the screen does

Frame (never moves): competition name and crest, a rail naming the scenes that have content, the clock, the sponsor strip. A scene change is the net line crossing the floor (about 0.6 s); reduced motion cuts straight over.

Scenes, in rail order:

| Scene | Shows | Skipped when |
|---|---|---|
| Table | One group or division table per turn; the heavy line is the qualification cut. Long tables page (8 rows) | no table stage with rows |
| Up next | Time and court as the two big figures; an unknown pairing names its feeders | nothing unplayed is scheduled or waiting |
| Bracket | Every knockout shape the product draws; unknown slots read "To be decided" | no knockout-type stage |
| Results | Newest result as the headline, the previous four beside it | no result yet |
| Live | The court board, compact. One match per turn, ordered by start time; the rail reads "Live 1 of N" | nothing in play |

- Scores everywhere use the shipped scoreboard (one line per side, a column per set, deciders shown).
- Football, hockey and ice hockey show the real match clock, through the court screens' clock change that ships first (branch `feat/tv-match-clock`; today the court screens show them no timer). Chess and board games show none; other sports keep time since the start, as the court board does.
- Live keeps today's rhythm: it comes round every other turn, so a live score is never minutes away however many divisions there are (builder check; my call).
- The holding scene shows only while no ticked division has started. A champion scene belongs to its division and appears when that division finishes; with no single champion (tie, groups only) the final table stands instead (my call).
- The holding scene is name, start time and sponsor, with no rail. A champion scene comes first for its division, with Table, Bracket and Results still on the rail.
- Several divisions: the channel takes the divisions in the competition's order, scene by scene within a division, and names the division in the frame. Live matches of all ticked divisions share one Live block.

## 6. Where it appears

- `/tv/<code>`: a new link kind, `slideshow`, beside `court` and `wall`; same 8-character codes, revoke and regenerate, on the competition's **Screens** page, with the division ticks.
- The existing addresses (signed-in competition and division slideshow; public competition and division `present`) draw the same channel. A division address shows that division only.
- The existing Full screen button and keep-awake stay.

## 7. Access and privacy

- Public addresses keep today's publish gates and name masking exactly, and today's cached 45 s refresh: the faster refresh is for the signed-in screen and the TV link only, so no new anonymous read door is opened (my call).
- A `/tv/<code>` slideshow shows what the court wall's code already may: that competition's board, without sign-in, private competitions included. It carries no scoring link and no QR. Revoking the link ends it.
- Quick matches get no slideshow in this version (they have the court screen).

## 7b. Owner decisions (2026-12-08, second round)

1. TV link content: divisions still in setup are hidden (as on the court wall); Up next lists today's matches only.
2. A paid organisation's brand colour and crest stay on the frame; the sport palette colours the scenes.
3. Sponsors as today: the signed-in screen and TV link show the sponsor strip under the same plan rules; the public Present page shows none.

## 8. Data and refresh

- Reuse the slideshow's existing data building (`server/slideshow-data.ts`); add what the frame needs (rail, live order, courts and times, champion).
- Signed-in screen and TV link: with `realtime`, push on the division topics with a safety read; without, every 5 s while a match is in play, 10 s otherwise. Public Present: unchanged.
- A refresh never restarts the rotation or jumps scenes; a scene that disappears is simply not visited next turn.
- Offline or stale: the court screens' health states.

## 9. Left to the builder (verify first)

- How today's ~21 e2e specs and unit tests that drive the old slideshow move across; none may be weakened.
- Bracket legibility at 1280x720 for double elimination with long pair names (today about 8px): split winners and losers into two turns if that is what keeps names readable.
- The migration for the new link kind and its shape rules, and how ticked divisions are stored (a division added later: shown, if "all" was left ticked).
- Request cost of one channel read for a large competition, and the rate limits.
- Help page "Put a court on a TV" and the slideshow help pages.

## 10. Tests owed

Unit, e2e, smoke and regression per the house rules; every scene's empty case stated first; sequences (match goes live, finishes, is voided, a division is unticked) on at least two sports; contract, import-boundary and no-QR tests as for the court screens.
