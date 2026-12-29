# Streaming in quick match: design

Status: **APPROVED by the owner on 2026-12-27**, including the limits in §6. Code facts read on `origin/main` at `e79a73a0b8`.
Extends `2026-11-03-quick-match-design.md` (it lifts "streaming" from that document's non-goals) and builds on
`2026-11-20-seazn-hosted-video-design.md`.

## 1. Intent

An organiser who is deciding on Seazn wants to try live streaming before committing (owner: "like org wants to try first").
They open a quick match, stream it from a phone with the live score, share the link, and see what their club would get.
Success is that organiser going on to create a club.

## 2. The owner's decisions

| # | Decision |
|---|---|
| S1 | Quick match gets a streaming option. |
| S2 | Seazn hosts the video (Seazn Hosted). No YouTube or other destination. |
| S3 | No sign-up to stream (approach A). |
| S4 | One stream runs for at most **1 hour**. |
| S5 | At most **3 streams per quick match**, counted by the quick match's id. |
| S6 | The button reads **Live Stream** and carries a **Beta** tag on its top-right corner. |
| S7 | Layout **B, the camera card**: one card on the page for preview, set-up, live and replay; it moves to the top while live. Mockup: `~/seazn-artifacts/2026-12-27_quick-match-stream_qms27a01/`. |
| S8 | The app is called the **Seazn Sports Mobile app** in all copy. |
| S9 | Set-up asks people to **scan** the QR code, not to choose between this phone and another. |

## 3. Goals, non-goals, anti-goals

**Goals:** first live picture without an account; score on the video; friends watch on the same quick match link; a clear step
to "Create your club" afterwards.

**Non-goals:** external destinations, OBS, sponsors on the video, buying credits, more than one camera, automatic start,
downloading the replay, moving a quick match into a club.

**Anti-goals**
- A guest stream stops a paying club from streaming.
- Guest video appears on any public listing, or is readable without a link the players sent (the quick match's own, or since 2026-12-28
  its video link, §12).
- Video outlives the quick match it belongs to.
- A second streaming path beside the existing one.

## 4. Approaches

| | A. No sign-up (**picked by the owner**) | B. Free sign-in to stream | C. Send them to a free club |
|---|---|---|---|
| Good | Fastest first try | A known person and a cap that holds | Least to build |
| Bad | Anonymous broadcasting on our bill; limits can be reset | One extra step | The quick match cannot move, so they start again |

Consequence of A with S5: the limit is per quick match, so a new quick match gives 3 more. The site-wide cap (§6) is what
bounds our cost, not S5.

## 5. The flow

1. The quick match page shows **Live Stream** (tagged Beta, S6) under the match up next, with "Free trial · 3 streams left · up to 1 hour each".
2. The tap turns the card into its set-up step:
   - **A QR code on every device**: "Scan with the Seazn Sports Mobile app", on the Android phone that will film (owner, S9).
   - On an Android phone only, a small link under it: "Filming with this phone? Open the app". A phone cannot scan its own
     screen. It falls back to the Play Store.
   - A line under them: "Anyone with this quick match link or the video link can watch. Make sure the people you film are happy with that."
3. The phone pairs. The card shows "Phone ready" and a **Go live** button.
4. While live, the quick match page shows the player at the top, for everyone with the link. The card offers **Stop**.
5. The stream ends on Stop, at 1 hour, or 1 minute after the result. The replay then plays on the same page.
6. After the third stream the button is replaced by **"Create your club: free Seazn credits every month"**, linking to `/start`.
   The number shown is read from the Community plan, never typed.

```
 Badminton · Sat 27 Dec
 1 of 3 matches played
 ┌──────────────────────────┐
 │  ▶ LIVE   Ravi 11 – 8 Sam │   only while live, or when a replay exists
 └──────────────────────────┘
 Up next · match 2 of 3
 Ravi v Sam
 [ Score this match ]
 [ Live Stream    Beta ]  Free trial · 2 streams left · up to 1 hour each
```

**Android only.** The capture app has only a Play Store listing in the product and help pages today, so an organiser with
only an iPhone cannot film. Watching works on any phone. The card says this before they try.

## 6. Limits

| Limit | Value | Who set it |
|---|---|---|
| Length of one stream | 60 min | Owner (S4) |
| Streams per quick match | 3 | Owner (S5) |
| Stop after the match's result | 1 min (a club's: 15) | Owner, 2026-12-28 |
| Given up when no picture arrives | 5 min (a club's: 10) | Owner, 2026-12-28 |
| Live at once in one quick match | 1 | My call |
| Guest streams live at once, whole site | 3 | My call: bounds cost |
| Storage kept free for clubs | a guest start is refused if it would leave under 300 recording minutes | My call: clubs come first |

- **What counts as a stream:** each Go live that actually got a picture. One that never went live does not count. Stopping and
  starting again counts again, so a quick match can never exceed 3 hours of video.
- The count is taken inside the existing start transaction, under the organisation lock, so two taps cannot both take the last one.
- The site-wide cap is the existing "courts at once" limit: every quick match lives in the one system organisation, so an
  override on that organisation is the whole-site number, and staff can change it without a release.
- When the site is full: "All free trial streams are in use. Try again in a few minutes." It does not use up a stream.
- An off switch for guest streaming alone: turning off the Seazn destination on the system organisation, which already
  refuses new starts and leaves running ones alone.

## 7. How it fits the system

**Reused unchanged:** stream codes, phone pairing, the phone app's routes, session states, the Seazn player, and the replay
move. The stop after the result is the same rule with a shorter time (1 minute).

**Changed or new**

1. **A guest door.** New routes under `/q/[token]/stream/...` for: show the code, read the phone and stream state, go live,
   stop. Each resolves the home token and checks that the fixture belongs to that quick match before anything else, then calls
   the existing usecases as the quick match system user (`systemAuth`), as Show on a TV does. Every quick match shares one
   organisation, so this check is the only thing between two strangers. Rate-limited per quick match, like the TV door.
   The organiser read models carry the organisation's balance and destination; the guest routes return only named fields.
2. **Price.** A guest trial stream costs 0 credits. `domain/stream-cost.ts` stays the one place that decides it, with a new
   `trial` reason. The system organisation needs no credits and never sees a checkout.
3. **Length.** `startBroadcast` writes the constant 180 into `max_duration_minutes` today. It takes the length as an input, 60
   for a quick match. Expiry already reads the session's own number, so the 1-hour stop needs no new timer. A phone start
   reaches the same function, so the limits live there and not in the guest route.
4. **Watching.** The public video read answers only for public fixtures, and quick matches are private. A new read behind the
   home token returns the same shape through the organisation-scoped read, after the ownership check. The signed video
   addresses are short-lived and never cached, as today.
5. **Score on the video.** The phone draws it, as it does for Seazn Hosted today. No server compositor.
6. **Deleting.** The page is gone at once, and nobody new can open the video. The signed addresses it already gave out last an
   hour, so someone who has the player open may go on watching for up to that long (corrected 2026-12-28). The daily cleanup
   already removes hosted replays whose match was deleted (`purgeFixturelessReplays`). A recording that had not been moved yet is
   removed from Cloudflare by the same cleanup, at its next pass, or the one after if it had not finished or its move had begun
   (corrected 2026-12-28: it was held for the move, which never comes once the match is gone, so it filled the storage clubs
   share until Cloudflare's own 30-day limit). This is for quick matches only: a club's recording is kept as before.
   It goes before its watched minutes are measured, so the cost staff see for a deleted trial may read low (accepted 2026-12-28).
   Two additions: deleting a quick match stops its open stream first, and going live counts as activity, which restarts the
   7 days, so an unsaved match can never expire while streaming.
7. **Migration.** One row: the "courts at once" override of 3 for the system organisation. Take the next free number at merge.

Replays live as long as the quick match: 7 days after the last activity, or for as long as it is saved.

## 8. What it costs us

The hosted-video design lists delivery at $1 per 1,000 viewer-minutes: a 1-hour stream with 10 viewers is about $0.60, so one
quick match's 3 streams are about $1.80. Viewers are not capped, as for clubs. Three streams running all day with 10 viewers
each would be about $43 a day, which is the worst case the site-wide cap allows at that audience.

## 9. When something goes wrong

- **Phone lost:** the existing reconnect and "phone not responding" rules, with guest wording.
- **Bad video:** staff can delete a streamed quick match from the admin quick matches page, which stops the stream and ends the link. An anonymous broadcast has
  nobody to contact, so this is required for launch. The quick match page gets a "Report this video" link to support.
- **Legal pages:** Terms and Privacy are checked for anonymous video before launch. Any wording change is the owner's to approve.

## 10. Tests

Happy-path tests for new work (owner, 2026-12-14), plus the three guards that protect other people:
- the walkthrough: set up, stream, watch on a second device, stop, replay, third stream, then the club invitation;
- another quick match's fixture or token is refused on every new route;
- the fourth stream and the start over the site cap are refused;
- deleting a quick match removes its video.

Screens are checked at 320, 768 and 1280. All copy goes in the 4 languages. The help page for quick match and the streaming
page are updated in the same PR.

## 11. Left to the builder

Exact route names, component split, polling intervals (reuse the panel's), and copy wording within the lines above.

## 12. The video link (owner, 2026-12-28)

The quick match's own link scores the match. A friend who only wants to watch should not be sent it, so the video has a link of its own on our
domain: `/watch/<code>`.

**What is on the page.** The Seazn Sports logo, the player (live, or the latest replay), what it is showing, the two names of that match, and
"Report this video". No Score, no Stop, and no link to the quick match. One link serves all of a quick match's streams: the live one, else the
latest replay, by the same rule as the camera card.

**Before the stream.** It can be sent early. The page then says "The stream has not started yet. Keep this page open. The video starts here by
itself", and it does, with no reload. The steps an open page goes through: waiting, starting, live, the replay on its way, the replay; or
"There is no video to watch" when what was streamed has ended and left no replay, until another stream starts.

**On the card.** "Share video", from the moment the phone is ready, through live and the wait, to the replay, with "People with this link can only
watch. They can't score." under it. It opens the phone's share sheet; where there is none, or it fails, the link is copied and the button says so.

**The code** is 16 random bytes (122 random bits) as 22 URL-safe characters, in `quick_matches.watch_code` (V611), made by the database when the
row is. So the card shows the same link every time, opening a page never writes, and a match made before the migration or by an older server has
one too. It is stored as it is, like a screen's code (`tv_links.code`): the card has to show it again, and it cannot score. It is not derived from
the home token or the id. The link dies with the quick match: at its expiry, on the saver's delete and on the staff's.

**The wall between the two links.** Each door looks in its own column for its own shape, so `/q/` doors refuse the watch code and `/watch/` doors
refuse the home token. There are two doors under `/watch/`, both GET: the state and the video. Neither they nor the page carry the home token,
the quick match's id, its name or its creator; the ids of the match on show and of those with a
replay to choose (§13) are in the answer with their two names, because the player's address is made of the id, and it opens nothing by itself. A code never made, one that is no code and one that has died get the same page and the same 404.

**How often an open page asks.** Every 15 seconds while something is on or on its way, as the card's viewers do. With nothing on, every 15 seconds
for ten minutes, every 30 up to an hour, then once a minute; a change, or coming back to the tab, starts that again. A hidden tab asks nothing,
and a "wait" from the server is kept. Drawing the page asks the video provider nothing.

**Reports.** The mail from "Report this video" carries the video link instead of the quick match's id, on both pages. Staff open the video from it,
or paste it into `/admin/quick-matches`, which finds the quick match by the link, the code or the id.

**Outside.** Never indexed, not in the sitemap, `private, no-store`, `Referrer-Policy: strict-origin`, and the code is scrubbed from our
telemetry like the home token. A chat app's preview is the same for every link: a title and the site's own picture, no names.

## 13. Replays of several matches (owner, 2026-12-28)

One quick match can have up to three streams, on different matches. The card and the video link show one button per match that has a
replay, above the video, the newest first and playing. No buttons when there is only one such match, nor while a stream is on air or
being set up. While a new replay is on its way, the earlier ones can be played. A choice
lasts until the next stream, or until the card is closed; then the newest plays. The parts of one match's replay stay the player's own
"Part 1 / Part 2". On the card a button says the match's label; on the video link it says the two names, with a number where two
matches have the same sides.

## 14. The card starts closed (owner, 2026-12-29)

A card with nothing to play (the offer, and every free stream used with no replay) starts as one row. The offer's row says "Stream it live",
with the Beta tag and the streams left; the other says that the free streams are used. Set-up, a stream, the wait for a replay and a replay are open as before. This device keeps both choices for the quick
match: a card somebody closed stays closed, and one they opened stays open.
