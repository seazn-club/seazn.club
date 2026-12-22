# Pilot landing page, badminton first — design

Date: 2026-12-21. Status: APPROVED by the owner 2026-12-21 ("3 Ok"); layout B confirmed twice ("no A").
Mock (layout and wording only): `~/seazn-artifacts/2026-12-21_pilot-badminton-landing_plb21a01/`
(served at `http://127.0.0.1:8765/2026-12-21_pilot-badminton-landing_plb21a01/index.html`; the picked
layout is `option-b.html`).
Source documents (owner's, outside the repo): "Seazn Club outreach playbook", "six week plan test",
"six week launch steps" (all dated December 2026).

## Intent

The six-week launch plan needs proof: one filmed event and one published case study by 31 January 2027.
The owner writes to badminton organisers by hand and needs one page to link in those emails. An organiser
who opens it must understand the whole product and the pilot offer without help, then sign up.

## Who reads it

A badminton organiser (club open, league night, charity day, academy tournament), in India or the UK,
arriving from a founder email or from a spectator page. Mostly on a phone. They have never heard of Seazn.

## The offer (owner, 2026-12-21)

- Pro free for 6 months.
- Unlimited live streaming, live remote scoring included, free until 31 December 2027. (The owner's
  phrase was "Live Sticker"; he confirmed it means live remote scoring.)
- In return: a short case study about their event, published only after they approve it in writing.
  A review is never asked for in exchange (platform rules and UK law; see the plan-test document).

## Goals

- One page, one action: **Sign up free**. No application form, no call booking.
- Every feature is shown by a short silent clip of the real product, beside two lines of plain text.
- Sign-ups from this page can be counted.
- A second sport can be added with copy and clips only, no new layout work.

## Non-goals

- No new sign-up flow, form, table or endpoint. No automatic grant of Pro: the owner switches it on by
  hand after the organiser messages support (the contact page) with their event date.
- No price on the page. No country named. No seat limit stated.
- Not in the main nav or footer for now; it is a link the owner sends. (Builder's call to confirm with
  the owner whether it enters the sitemap; default: yes, indexable, canonical per language.)

## Anti-goals

- A claim the product cannot keep. Every sentence on the page is proven against the product before it
  ships (list below).
- Invented illustrations. Real screens with demo players only (standing marketing rule).
- The words "tournament software" anywhere (standing copy rule).
- Tying the free offer to a review.

## Approaches considered

1. **A, "Watch it run".** Hero with the phone scoring clip, then one clip player with numbered tabs (the
   affiliate kit's `ClipPlayer`), then the deal as two cards. Shortest. Trade-off: clips sit in one box,
   so a visitor who does not tap the tabs sees one clip, and no clip says why it matters.
2. **B, "Follow the day" (PICKED by the owner, 2026-12-21).** The deal sits in the hero as a ticket with
   the sign-up button. Below, the page walks one event day in time order; each moment has its own clip
   beside its text. Longer, but each feature arrives with its reason, which is what the owner asked for
   ("they must be able to understand all, easily").
3. **Application form or book-a-call as the action.** Dropped by the owner: a sign-up button, with the
   rest handled in the email thread.

## The page (Option B)

Route: `/[lang]/pilot/badminton`, inside `MarketingShell`, house marketing theme (the mock's colours and
fonts are stand-ins). All four languages (en, fr, es, nl) in the `marketing` dictionary. Built on a
shared pilot template driven by one per-sport data object (moments, clips, copy keys), so
`/pilot/<sport>` for another sport is data only.

Order, top to bottom:

1. **Hero.** Eyebrow "Badminton pilot · early 2027". H1 (mock: "Sixty matches. Four courts. One phone
   each."). One line of lede. A "See the day" jump link.
2. **Deal ticket** (beside the hero on desktop, directly under it on phones): Pro free for 6 months;
   unlimited live streaming free until 31 December 2027; we set it up with you and stay on call; in
   return a short story you approve first. **Sign up free** button. Under it: "After you sign up, message support
   with your event date to claim the offer. A person answers." ("message support" links the contact page.)
3. **The day**, eight moments on a vertical timeline. Desktop: text and clip side by side, alternating.
   Phone: stacked, timeline rail on the left.

   | # | When | Moment | Clip |
   |---|------|--------|------|
   | 1 | Two weeks before | Create the event in a minute | HAVE: affiliate kit `set-up.mp4` |
   | 2 | A week before | Add your entrants, draw out | RECORDED 12-21: `entrants-draw.mp4` |
   | 3 | The night before | Every match has a court and a time | RECORDED 12-21: `schedule.mp4` |
   | 4 | First serve | A volunteer scores on a phone | HAVE: phone-app clip (scoringimage session) |
   | 5 | Court 3 has no scorer | Send a link to whoever is free, or print the QR sheet | RECORDED 12-21: `umpire-qr.mp4` (owner asked for the QR sheet PDF) |
   | 6 | All day | Players stop asking you the score | RECORDED 12-21: `public-page.mp4` (phone) |
   | 7 | The final | Live on your YouTube channel | OPEN: owner to choose (real go-live, the score graphic alone, or a still) |
   | 8 | Monday | Results stay. We write your story. | Still is enough |

4. **Questions** (native `details`, FAQPage JSON-LD through the shared `Questions` component).
5. **Closing band** with the same button.
6. **Phones only:** a pinned bottom bar with the offer in three words and the button.

Sign-up link: the existing sign-up entry (`/start`, as `AttributionLink` and `RunYourOwnCta` use) with
`utm_source=pilot&utm_medium=landing&utm_campaign=pilot-badminton`, and a tracked click event, following
those two components.

Clips: reuse the affiliate kit's behaviour (poster first, play only while on screen, still for
reduced-motion visitors until they press Play, no sound). On this page each clip is its own player, not
a tabbed set. Phone-shaped clips sit in a phone frame; desktop-shaped clips in a plain night frame.

## Media

- **Have, in the repo:** `apps/web/public/affiliates/kit/video/{set-up,remote-scoring,live-scoring}.mp4`
  with posters; all three already show a badminton division. `set-up.mp4` shows competition, division,
  format, rules and the generated fixtures. It does NOT show entrants being added (owner noticed,
  2026-12-21), so moment 2 needs its own clip.
- **Have, outside the repo, not yet reviewed by the owner:**
  `/Users/ashokhein/Desktop/seazn-scoring-shots/` (phone-app badminton stills and a 5.9 s scoring clip,
  720x1438; other sports in the same folder). Nothing there is committed.
- **Need recording** (real product, demo club, scripted Playwright at 2x on a local build, per the
  marketing capture rule): adding entrants then the draw; the court schedule; the public competition
  page on a phone; streaming.
- Streaming clip: going live costs a credit and publishes. Builder proposes how to capture it without
  going live, or the owner records it.

## Recorded 2026-12-21 and what recording proved

Clips and posters are in the mock folder's `video/` and `img/`; the capture script and renderer are in
its `capture/`. Clips are edited: waits are sped up and the pointer is drawn in afterwards. QR codes in
`umpire-qr.mp4` are unmasked test links for a throwaway local database (the affiliate kit masks its
QRs; the owner asked for the sheet to be shown).

- PROVEN: the schedule board refuses a court clash ("Can't schedule here. Two matches would use the same
  court at the same time.") and a player in two matches at once.
- PROVEN: CSV import of entrants works ("Added 6 entrants.").
- FALSE, removed from copy: pasting a list of entrants. The Entrants tab has typing and CSV import only.
- PROVEN: "Print scorer sheets" makes an A4 PDF of cut-out cards, one per match, each with a QR.

**Tests (owner, 2026-12-21):** happy path only for pilot pages. No mutation cases, no edge sweeps.

## Claims to prove before any copy ships

Each is in the mock and unproven by this session. Drive the product; do not infer from code.

- Entrants can be typed, pasted or imported, and players can enter themselves online.
- The schedule refuses a court clash and a player in two places.
- A scoring link works for one match and stops when the match is finalised.
- The score appears on the stream without the organiser doing anything.
- Results stay online after the event, and after Pro ends.
- 3 games to 15 and 3 games to 21 are both selectable for badminton; singles and doubles.
- Offline scoring is claimed for the Seazn app only (Android 12 or later), never for the web pad.

## Open, the owner's to answer

1. ANSWERED 2026-12-21: "Live Sticker" means live remote scoring. The page says "live remote scoring".
2. ANSWERED 2026-12-21: the phone clip keeps games to 21. (`set-up.mp4` shows 3x15; the questions
   section says both are selectable, so the two clips do not contradict the page.)
3. ANSWERED 2026-12-21 (owner gave the Companies House link; record read the same day): ONRYDE UK LTD,
   company number 14072563, registered office 82a James Carter Road, Mildenhall, Bury St. Edmunds,
   England, IP28 7DE; active, private limited, incorporated 27 April 2022. The record page does not
   state the place of registration; "registered in England and Wales" is expected for an English
   registered office but is the owner's to confirm, as is the contact email for the line.
4. **Brand in the source documents is "Seazn Club".** The page uses Seazn Sports (owner ruling
   2026-12-16). Confirm the outreach emails will too.

5. ANSWERED 2026-12-21: no welcome-email step. After sign-up the organiser reaches out to support to
   claim the offer. The page links the existing contact page (`/[lang]/contact`, which mails the inbox
   with the sender as Reply-To) and asks for the event name, city and date. No new flow is built.
6. **How Pro for 6 months and streaming to 31 December 2027 are granted with no card.** Expected: an
   admin entitlement override (`org_entitlement_overrides`, with an expiry), as used before to comp an
   org to Pro. Not verified that one override can express unlimited streaming that outlives Pro. "No
   card" and "streaming stays free after month 6" stay off the page until the owner has done it once on
   staging.
7. ANSWERED 2026-12-21 ("1 2 OK"): the owner has seen the phone-app scoring clip in the mock and accepts
   it. It may go in the repo. On item 6 the same message says OK; this session reads that as "agreed, the
   owner will grant it by hand", NOT as "done once on staging". "No card" stays off the page until the
   owner says the staging grant worked.

## Settled after the builder check (this session's calls)

- **Clips are part of this build.** The plan includes capturing moments 2, 3 and 6 from the demo club.
  The page may ship with a real still in a slot whose clip is not ready; it never ships a placeholder
  from another screen. Moment 7 (streaming) ships as a still of the real stream until a clip exists.
- **Full `MarketingShell`**, the same nav and footer as every marketing page (one theme, one layout).
  The mock's stripped header is a drawing shortcut. The page body carries no price; the nav may.
- **"Counted" means analytics**: a tracked click event plus the UTM on the sign-up link, read in
  PostHog. Nothing is stored against the account; sign-up does not record UTM today.
- **No link from spectator pages to this page.** `RunYourOwnCta` and `AttributionLink` are untouched.
  Visitors arrive from the owner's emails.
- **No end date on the page or offer** beyond the dates in the offer itself.
- **Build in a fresh worktree from `origin/main`.** The main checkout is behind: the affiliate kit
  clips and `ClipPlayer` exist only on `origin/main`.

## Left to the builder

- Component split, dictionary key names, the per-sport data shape.
- Whether `ClipPlayer` is generalised or a small single-clip player is written beside it.
- Tests per `docs/superpowers/RULES.md` and `TEST-STRATEGY.md`; the page joins the marketing meta-budget
  test, the sitemap, and the e2e width matrix (320, 768, 1280 screenshots, no horizontal scroll).
- Help, blog and marketing follow-up per `docs-follow-product` (likely "neither affected": a new page).

## Calls made by this session, not by the owner

- Route `/pilot/badminton` and a shared per-sport template.
- UTM tag values.
- Splitting the old "set up the draw" moment into "create the event" and "add your entrants".
- The year: the owner wrote "Dec 31, 2017"; this document reads it as 2027.
- Headline and all body wording in the mock.

## Added 2026-12-21 (later the same day)

- **Four sports, one template (owner: "design pilot for cricket and football and icehockey as well").**
  Mock pages: `pilot-cricket.html`, `pilot-football.html`, `pilot-icehockey.html` in the mock folder,
  generated by `build_sports.py`. Each keeps the badminton order and adds one moment of its own:
  cricket the toss (batting order, first bowler), football substitutions, ice hockey penalties. Venue
  words follow the sport (courts, grounds, pitches, rinks). Routes: `/pilot/cricket`, `/pilot/football`,
  `/pilot/ice-hockey` (slug hyphenated, dictionary keys unhyphenated, as the sport pages do).
- **The phone app does not score ice hockey** (reported by the scoringimage session from the app's code:
  pads exist for badminton, table tennis, tennis, volleyball, cricket, football and chess only). The ice
  hockey page says "in the phone browser" and makes no offline claim.
- **Stream moment (owner picked option 2):** the product's real on-stream score graphic, recorded alone
  with no camera picture, until a real go-live clip exists.
- **Sign-up href corrected:** marketing "Start free" buttons go to `/login?tab=signup`, not `/start`.
  The pilot button uses that with the UTM tag, plus a tracked click event.
- **Contact page takes only `?topic=`** (more-orgs, billing, help, other). No subject or message prefill,
  so the page asks the organiser to mention the pilot and their event date.
- **A sport's page goes live only when its clips exist.** Badminton first; cricket, football and ice
  hockey each flip on when their clips are recorded and looked at.
- Unverified sport copy in the mocks, to prove before it ships: cricket "T20, one-day, or a league with
  playoffs"; football "halves or quarters, your match length"; ice hockey "19 infractions by name".
- **Stream clip RECORDED 2026-12-21:** `stream-score.mp4` (12.0 s, 1560x878) and `poster-stream-score.webp`
  in the mock folder; viewed as a contact sheet by this session. Route `/overlay/fixtures/<id>` on a
  solid #150b36 ground. Shows MATCH POINT, GAME 2 21-18, MATCH WON 2-0 and the result card. Stand-ins
  to keep in mind: the capture sent the "score changed" signal itself because the local server has
  broadcasts off (so "the score appears by itself" is NOT proven by this clip), frames were stepped on a
  virtual clock, and the match timer reads about 24 minutes. The score box is small in the frame (about
  370x55 px, top left) for the first 6 s; the page should give this moment a wide slot or crop to the
  top-left region.
- **Cricket, football and ice hockey clips RECORDED 2026-12-21** (20 clips, in the mock folder as
  `<sport>-<clip>.mp4`; end frames viewed by this session). Proven on screen: cricket offers T20,
  One-day, The Hundred and Test, and formats with playoffs; football's variant sets halves or quarters
  (11-a-side, youth, 5/6/7-a-side, mini-soccer) and half length is settable; ice hockey's "What for?"
  lists 19 infractions (Tripping first, Other last) and seven classes; team CSV import and the clash
  refusal work in all three. Stand-ins as for badminton, plus: public-page and stream scores were sent
  through the events API, not tapped; in the ice hockey goal clip "Power play" is picked with no
  penalty running (retake before it ships). The refusal message says "court" for grounds, pitches and
  rinks, so the schedule copy must not promise sport wording. The ice hockey stream clip ends on a
  near-empty frame (small score box only); pick its poster from the PENALTY or GOAL moment.

## Layout changed 2026-12-22 (owner)

- Owner approved the mocks ("mocks are approved. implement it"), then on being shown the choice picked
  **Option A, "The whole event in six clips", for all four sports** (answer "1" to: switch all four to
  the six-clip layout and drop the hour-by-hour timeline). This SUPERSEDES every "Follow the day" /
  Option B / timeline / moments statement above. Cricket, football and ice hockey are "like badminton".
- Page order: hero with one phone scoring clip and three facts; one clip player with six clips (add
  entrants and draw, schedule, score on a phone, hand scoring to an umpire, what players see, stream
  the final); the deal, both sides; three steps; questions; closing.
- The Option A mock carried stale lines; the settled facts still bind: Pro free for 6 months, no "No
  card", "type them in or import a spreadsheet" (no paste), claim the offer by messaging support.
- The sport-specific extra moments (cricket toss, football substitutions, ice hockey penalties) are not
  separate sections in this layout. Ice hockey's scoring clip is the penalty clip.
