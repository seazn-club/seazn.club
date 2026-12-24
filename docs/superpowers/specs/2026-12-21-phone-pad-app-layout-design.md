# Phone pad: app-style scoring in a mobile browser

**Status:** approved by the owner 2026-12-21, including the designer's calls on start, result, undo, toss, picks and Other runs. Layouts picked by the owner 2026-12-21 (cricket option A, badminton option A).
**Mockups (layout, behaviour and look: the pad is built with the mockup's dark look, owner 2026-12-22; the *Match* menu keeps the house light theme):**
`~/seazn-artifacts/2026-12-21_phone-pad-cricket_ppc21a01/` (`index.html` cricket, `badminton.html` badminton), served at
`http://127.0.0.1:8765/2026-12-21_phone-pad-cricket_ppc21a01/`.
**Replaces, below 768px and only for sports that have a phone board:** `2026-09-02-scorepad-v3-phone-composition-design.md`.
**Model to follow:** `seazn.club.capture`, `docs/specs/2026-11-07-s2-4-cricket-design.md` and
`src/ui/screens/Cricket*.tsx`, `src/ui/components/PadContent.tsx`, `ScoreHalf.tsx`.

## 1. Why

The owner: the pad on a phone browser is "very small and hard to score, especially cricket". The controls are small and
share the screen with site chrome, cards and a long scroll. The capture app has already solved this layout.

## 2. Goals, non-goals, anti-goals

**Goals**
- Below 768px a scorer sees one full-screen pad with no page scroll: score, large keys, Undo in thumb reach.
- The same layout as the capture app, so a scorer can move between the two.
- Cricket first, then badminton. The frame is reusable by the other sports.
- Both doors: the courtside link (`/score/{token}`) and the organiser's fixture page.

**Non-goals**
- No engine, scoring-rule, API or database change.
- No change at 768px and up.
- No other sport in this work. A sport without a phone board keeps today's phone layout.
- No new kind of scoring entry. In particular *Other runs* (5, 7, an all-run 4 or 6), which the app has and the web pad does
  not at any width: it is a follow-up for phone and desktop together.
- No install prompt, no vibration, no new offline behaviour.

**Anti-goals**
- A second scoring implementation. The phone view draws state and sends the same events as today's pad.
- A key that moves under the thumb after a ball or a rally.
- An action a scorer has today that cannot be reached on a phone.

## 3. Owner decisions

| # | Decision |
|---|---|
| D1 | A separate phone layout is allowed for the pad. This relaxes "One DOM, branched, never a second phone tree" in `AGENTS.md` for the pad only; that section is updated in the first PR. |
| D2 | Cricket: option A. Runs 0 1 2 / 3 4 6; Wide, No-ball, Bye, Leg-bye; Out, Undo, More. |
| D3 | Badminton: option A. One side above the other, each half one button. |
| D4 | Order: cricket, badminton, then the other sports. Football and hockey need their own mockups. |

Everything below not in this table is the designer's call, open to correction.

## 4. Approaches considered

1. **A phone view over the existing pad state (picked).** Best result; costs a second layout to maintain.
2. **Restyle today's pad with CSS.** Keeps one layout, but the site header, cards and scroll stay.
3. **Send scorers to the native app.** Least work; no help to anyone who will not install it.

## 5. Structure

- `PadHostV3` keeps all state: the queue, held taps, lineups, sheets, bands, clock, refusals. Its final render branches:
  today's tree, or `PhonePad`.
- The full-screen frame has three states: **start**, **scoring**, **result**. Start is drawn by the two host pages today
  (`device-score-pad.tsx`, `fixture-console.tsx`), so they put their existing Start and toss handlers inside the frame. For
  scoring and result the pad itself draws the frame: below 768 a sport with a phone board keeps its pad mounted after the
  result, so Undo is one rule throughout. At 768 and up the mount rules do not change.
- `SkinDefV3` gains one optional member, `phoneBoard(view)`, returning a typed spec (a keypad board or a two-halves board).
  A skin without it renders as today at every width. No sport conditions inside `PhonePad`.
- Phone keys are built from the skin's existing `TileSpec`s by id, so their payload, enabled state and sheet are the ones
  used today. The phone spec chooses only place and size. **Any visible tile it does not place appears in More**, so an
  action can never be lost.
- Only one of the two trees is mounted. The queue lives above the branch, so switching loses no tap.
- **When it applies:** viewport width below 768 and height at least 440. The choice is re-made when the *width*
  changes: an on-screen keyboard shrinks the height and must not swap the layout mid-entry. A phone on its side therefore
  gets today's layout. A window that was too short is looked at again when it gets taller (a turned phone can report its new
  width first; a split screen can be dragged).
- The server cannot know the width, so first paint must not flash the desktop pad on a phone.

## 6. The frame, every sport

Top to bottom, filling the visible height (`100dvh`, with safe-area padding):

1. **Bar, 48px:** *Back*, sync state, then two icons as in the app: *Match details* (i) and *Activity* (clock). Back on the pad always goes to the match's start screen (owner, 2026-12-23), for
   every sport and both doors, during the match and after it.
2. **Board:** the sport's.
3. **Last-tap line:** the last thing recorded, or a refusal in the caution colour with its Dismiss.
4. **Keys:** the sport's. Undo is always here.

- **Match details and Activity** hold what today's page shows around the pad (owner, 2026-12-23; the Match menu is gone). Match
  details: where the match belongs, court, time, rules, recording level, and on a scoring link the notices, a time call and
  *Open in app* when offered. Activity: the entries with Void, and on a scoring link *Void my last entry* above them. On the
  fixture page, Stream, Remote scoring, Lineup, Match rules and Match actions stay on the page behind the pad.
- **Sheets** come from the bottom, over the keys, and disable them while open. Every guided sheet, swap sheet and More
  list of today renders inside this sheet frame. Tapping outside cancels and records nothing.
- **Required questions** (today's choice dock, the ending prompt after a disqualification) open as a sheet.
- **Optional detail** (today's detail dock on a held tap) never opens by itself. The last-tap line shows *Add detail* while
  the tap is held, and that opens it.
- **Undo** takes back this scorer's own entries, newest first, one per tap, and can be tapped again, as in the app. A tap still
  held on the phone is dropped; a sent one is voided. It is disabled when the newest live entry (ignoring voids and what
  they voided) is someone else's: it never voids another scorer's entry, on either door. Voiding others' entries stays in
  the activity list for an organiser. This is a new target rule: today's *Take back* works once and, on the fixture page,
  can take another device's entry. Desktop keeps today's behaviour.
- **Start:** the match card (sides, division, court, time) and Start, then the sport's own questions in the place it needs them.
  In a division nobody has started, Start on the fixture page first asks the division's own Start confirmation, over the pad.
- **The way back** (owner, 2026-12-23): pad, start screen, then where the scorer came from. The start screen of a match under way has
  *Continue scoring*; after the result it has the result and *View match*. It has a Back of its own only where there is something behind
  it: the match page, or the quick match's own page. A division's scoring link has nothing behind it, and there the start screen links to
  the match's public page instead (not of a private competition). The place is in the address (`?pad=start`, `?pad=open`), so the browser's
  Back takes the same steps. The pad stays mounted under the start screen, with what it has not sent, and the start screen says so. When
  the match starts, here or on another phone, the start screen gives way to the pad.
- **Result:** the board with a result banner, Undo while today's page allows one, and *Back* in words beside it. No other keys. It stays full
  screen until the scorer leaves.
- **Screen stays on** while the pad is open, using the existing `useWakeLock`.
- **Fixture page:** below 768 the pad's place shows the score and a *Score* button (*View score* once the match is over), which
  opens the pad full screen. That score is the page header's, so it counts a tap this phone still holds. Reloading with the pad open reopens it.
- **Accessibility:** targets at least 44px, sheets trap and return focus, the last-tap line is announced, contrast AA,
  reduced motion respected.

## 7. Cricket

**Board:** batting team; score and overs; chase or innings line; striker (marked), non-striker, bowler with figures; this
over's balls. Tapping the score or the players opens the Players sheet.

**Change bowler, in More** (owner, 2026-12-23; the button beside the bowler is gone): one row for both moments. Until he has bowled
a ball of this over he is only this pad's pick, so it opens the pad's own question again ("Who bowls next?"), with who it is now
marked and *Close* in the place of Undo; it records nothing. From his first ball on it is the engine's own change: who completes the
over, then why, one entry. It is there only when somebody else may bowl, and never in a super over under way, where the engine takes
no change. The Players sheet keeps its bowler pick.

**Match detail, under this over's balls** (owner, 2026-12-22): the over before, with its bowler, what it cost and its balls,
smaller than this over's; then three boxes.
- *The over before* is of the same innings only. Both overs are cut the way the engine counts them, by the balls that count: when a
  ball in a finished over is taken back, the ones after it move up. Its runs are everything the side scored off it, byes and penalties too. After a
  change in the middle of it, it is in the name of the bowler who finished it.
- *Partnership*: the runs of the side since the last wicket, extras too, and the balls that count. A batter who retires hurt does
  not end it; one who retires out does. Left out between a wicket in a super over and the next ball, when nobody has walked in.
- *Last wicket*: who was out, the one run out included, and the score it fell at (*12/1*); *None* before the first.
- *Extras*: wides, no-balls (the penalty run only), byes, leg byes and penalties of the innings.
- They are the engine's own scorecard of the same ledger, with what was taken back left out. Before the first ball, between
  innings, once the match is over, scored over by over, or while the score on the screen is not the ledger's (an entry refused or on
  its way), there is no detail at all.

**The same detail at the top of the Players sheet** (owner, 2026-12-22), under its title, on every phone size: in a browser most
phones are too short for the board to have it (an iPhone 14 page in Safari is about 664 high), and there it is one tap on the score
or the names away. It is the board's own data and drawing, so all the rules above hold: a part that is not known is left out, and
with none the sheet starts with the picks. It is 114 high (the over before 52, the boxes 54, a gap of 8) and text only. The picks
under it are in sight without scrolling from a height of 568. On a sheet, which is as light as the balls are on the board, the balls and the
boxes have the board's ground instead. A sport whose board gives no detail has the sheet as it was.

**An entry the pad's own fold refuses** while the server has not answered is not in the score, so it is not among this over's balls
either: they are read from the entries the score was folded from.

**Heights:** run keys, extras, and Out/Undo/More are 80, 54 and 62 with run numbers of 50 from a height of 740; 64, 48 and 56
with 42 below it; 54, 44 and 48 with 38 at 540 and less. Gaps 8. When height is short, give way in this order: the three boxes
(shown from 810); the over before (from 748, and not under the keys of 64, where it would come back at 739 after leaving at 747);
gaps; the
chase joins the innings line, which then leaves the run rate out ("Need 6 from 118 balls · Innings 2"; beside a DLS par the innings goes too, it is always the second); the over strip loses its heading and its balls get smaller; the score gets smaller; the strip
hides; the last-tap line hides (a refusal always shows); only then the keys, never below 44. The strip still shows at
320 x 568. Checked down to 320 x 460.

Two things are taller than one line now and then, and neither may make the board scroll or move a key. A notice of two lines
("No bowler is eligible to open the next over.") takes its second line from the room of the balls, which are few or none when it
shows, so the strip is 60 either way. A refusal of three lines or more is taller than the 44 of the last-tap line: the board gives
up what it must, in the order above, for as long as the refusal shows, and the keys keep the size and the gaps of the height. From
a height of 644 every refusal fits. At 320 x 568 one of up to five lines does; the longest ("this match already has a result", eight
lines in Spanish and Dutch) is 38 too much there, and the board scrolls by that until it is dismissed.

**Look:** the board's ground from the bar to the keys, colours from the sport's board palette, and the condensed display face
for everything that is read at a glance (names, score, overs, keys, titles, answers). Run keys are outlined, 4 and 6 in the
score's colour, extras and Out in the caution colour. Sheets are one step lighter than the ground. The values are the
`--phone-*` tokens in `globals.css` (`.phone-night`), the only place they are named.

**Flow**
- A run key records at once. Wide, No-ball, Bye and Leg-bye open their sheet and ask the runs. Out opens the wicket sheet.
- When an over ends, "Who bowls next?" opens by itself. Bowlers who may not bowl are greyed with the reason. Undo is on it.
- After a wicket, the next batter is asked in the wicket sheet, as today.
- **More:** every other tile and engine action offered now, among them retire, review, close innings, declare, penalty and
  change bowler. *Swap strike* is also there; today it is a pick on the striker chip, not a tile, so it needs its own row.
- **Players sheet:** both batters and the bowlers used, with figures, who is out, who is yet to bat, and today's picks (striker,
  non-striker, bowler) with their reasons when blocked, under the match detail. Read from the match state. No reordering of the batting order.
- **Before the first ball:** toss, with team names, on the whole screen, sent **before** the match starts because the engine
  refuses it afterwards; then the openers; then the first bowler. The toss is new on an ordinary courtside link, where today
  only a quick match asks it; it can be skipped wherever it can be today.
- **Picks are never silent.** The first two in the team sheet are marked as openers and the scorer confirms or changes them.
  The bowler is never pre-selected.
- **Innings break and super over:** the same openers and bowler questions, under a line saying which innings is next.
  From the second super over on, the questions and the board number it (*Super over 2*). The over strip never mixes the balls
  of two innings, and shows a penalty with its runs (*p5*).
- **Result:** the winning line and both scores. The post-match scorecard entry of today is in More, whose key stays under them.
- **Players not entered, or a recording level without balls:** the score and one large *End of over* key, which opens
  today's over sheet, with Undo and More.

## 8. Badminton

**Bar:** games won, large, beside the sync state. **Under it:** "Game 2 of 3" and the interval note.

**Board:** two equal halves, home above away. Each shows names (two lines at most), serving mark with service court,
points, finished games and card marks. The whole half awards the rally. The
serving side has a lit edge. A counted tap flashes the half (not with reduced motion).

**Below:** the last-tap line with Undo beside it, then Sanction (home), Sanction (away), Set score. *Set score* is
accepted only before a game's first rally; after that the key is away until the next game, and its row keeps its height, so nothing
moves. If a tile ever has no key, the frame adds a More key under them. When the match is decided, the halves stop taking taps and the result state shows (§6).

**Differences from the mockup:** it shows "Game point" and "Match point", which the web pad has no source for. They must come
from the engine, so they are left out and recorded as a follow-up (the app's `setBasedPointCall.ts` is the model). The
mockup also lets Set score work during a game, which the engine does not.

## 9. Text and docs

- New strings go into all four dictionaries, then regenerate the keys. Reuse an existing key wherever the words match.
- Help pages that describe the phone pad change in the same PR; follow `docs-follow-product`.

## 10. Proof

- **Unit:** the phone spec places or sends to More every visible tile, for each phase and recording level, with the count
  checked reported and zero a failure. The fit rule is tested at each step.
- **Undo:** repeated undo, undo of a held tap, undo after another device scores, and undo of the winning point, on both doors.
- **Start to result:** each sport from Start, through its questions, to a result, on both doors.
- **E2E, all five phone widths:** no page scroll; every key at least 44px and reachable by `elementFromPoint`; keys do not
  move across a full over, a wicket, a refusal and an undo; a scored sequence matches the ledger. At 768 and 834 today's
  pad is unchanged.
- **Control-set check, 320 against 1280:** every action on desktop is reachable on the phone.
- **Existing specs** that drive the pad at phone widths are updated to the new controls without weakening an assertion.
- **By hand:** an over with extras and a wicket, and a badminton game, in the real product on both doors.
- **Owner:** screen-by-screen sign-off at 320 and 390 before merge, plus a real iPhone and Android check.

## 11. Delivery

One branch, `feat/phone-pad`. Cricket with the frame first; badminton once cricket is working. Other sports follow as
separate work, each with its own mockup.

## 12. Known limits

- iPhone Safari keeps its own bars unless the page is on the home screen.
- Safari's edge swipe can still leave a courtside link; recorded taps are safe in the queue.
- Between September's phone layout and this one, unconverted sports look different on a phone until their turn.
