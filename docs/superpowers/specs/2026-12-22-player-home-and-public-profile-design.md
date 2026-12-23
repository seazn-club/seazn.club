# Player home (`/me`) redesign and public player profile

Status: approved by the owner, 2026-12-22 (builder check done; what it settled is at the end, simplified at the end).
Mockups: `~/seazn-artifacts/2026-12-22_player-home-and-public-profile_php01/index.html`
(local server: `http://127.0.0.1:8765/2026-12-22_player-home-and-public-profile_php01/index.html`).
Mockups decide layout and behaviour. The build uses the house theme and components.

## Why

The owner called `/me` "clumsy and messy". On their staging account it is 4,930px tall, about five screens:

- Career and per-division stats show overlapping numbers and take 40% of the height.
- "Next match" is only the first in the list; all six upcoming matches have no date.
- In / Maybe / Out repeats on every match, dated or not.
- 19 team pills, most of them the player's own name.
- Photo and privacy controls repeat per club at the bottom, with Lichess under them.
- A new player sees a mostly blank page.

The owner also asked for a link a player can create to share a public profile with their stats. Today's public
player page covers one competition in one club and needs the organiser's plan.

## Goals

1. A player finds matches, stats, teams and settings without a long scroll.
2. A player can turn on one public link that shows their career across clubs, and turn it off.
3. Sharing never publishes something a club, a competition or another player keeps private.

## Not in scope

- Changing the per-competition public player page or its plan rules.
- Search or a directory of profiles; following players; comments.
- Choosing which sports lead the card, themes, or editing stats.
- Merging a player's club records into one.
- Changing how stats are calculated.

It would be a failure if a player could not reach something they can reach on `/me` today, or if a link that has
been turned off still opened.

## Approaches

**`/me`.** A: profile header and tabs. B: a dark player card beside one scroll. **Owner picked A** (2026-12-22):
it cuts the scroll most and keeps everything one tap away.

**Public page.** A: results first, light. B: player card first, night. **Owner picked B** (2026-12-22): it is the
page people show off, and it still lists recent results.

**Where the public page lives.** Extending the per-competition page was rejected: it belongs to a club, follows the
club's plan, and cannot add up a career. A new page owned by the player was chosen (builder's call).

## Part 1: `/me`

**Header.** Photo or initials, account display name, "4 sports, 22 matches, 3 clubs", and Share profile. The photo is
the first one found across the player's claimed club records. "Sign out" stays in the top bar.

**"Events you run"** replaces the "Console" wording in the top bar: same target (the organisation home), still shown only
to people who belong to an organisation. An outside tester created a league, landed on `/me`, and thought it was gone
because "Console" did not say where it was. No list of events on this page. (Owner approved, 2026-12-22.)

**Above the tabs, only when present:** the claimed and Lichess messages, active suspensions, officiating invites
waiting for an answer.

**Tabs.** Matches, Stats, Teams, Settings, plus Officiating for anyone who has it today. Matches opens first; an
official with no player record opens on Officiating. The tab is in the URL (`?tab=`), so links and Back work.
Existing links keep working: `/me#quick-matches` opens Matches at that section, and the Lichess return shows its
message with Settings open.

| Tab | Contents |
|---|---|
| Matches | Next dated match, large, with In / Maybe / Out and check-in state. Other dated matches with the same controls. "Waiting for a date (n)" as short rows with no answer buttons, three shown on phones, then "Show n more". Recent results. Quick matches, with rename and delete. |
| Stats | One card per sport, most matches first. Divisions fold inside their sport, each keeping its public card link when it has one today. |
| Teams | Grouped by club. Entries under the player's own name collapse into "Playing as yourself, n divisions", which opens the list. |
| Settings | Public link, privacy and photo per club, connected accounts (Lichess). |
| Officiating | Today's officiating lane, unchanged inside. |

If no match has a date, the big match card is replaced by one short sentence. An answer already given to a match
that loses its date is kept and shows again once it has one.

**New player.** One short message, then: start a quick match, add your photo, link Lichess. People who belong
to an organisation also get "Events you run" here, first. The "run your own"
prompt stays for people who run no club, once, at the bottom.

## Part 2: sharing

Share profile opens a sheet on phones and a dialog on desktop.

- **Off (default):** what people will and will not see, and "Turn on link".
- **On:** the link, Copy link, Preview, the name on the page, and a switch per club.

Rules:

1. Free for every player. The club's plan does not matter.
2. Turning it off makes the page "not found" on the next load, with no cached copy left. Turning it on again
   restores the same address.
3. The address is `/p/<name>`, from the name when first turned on. If taken, it gets a short random ending. A
   later name change does not change the address.
4. The name defaults to the account display name and can be edited.
5. At first turn-on every eligible club is included. A club joined later starts **off**.
6. A club can be included only while "Show my name publicly" is on there. If that is turned off, the club leaves
   the page at once and its switch is disabled with the reason.
7. If any of the player's claimed records is under 16 (the existing consent lock), there is no Share button, and an
   existing link stops opening. A record with no date of birth is not locked, as today.
8. Staff viewing as a player cannot turn a link on or change it.
9. Deleting the account deletes the profile. The personal data export includes it.

## Part 3: the public page

Night stage, using the approved card. Signed-out visitors can open it.

- **Card:** name, photo or initials, matches and clubs, then up to four sports.
- **Sports:** ordered by matches played, then by name. One to three fill the width. Five or more show four, then
  "n more sports", which opens a compact list.
- **Headline number per sport**, first that exists: wins and losses; games or sets won and lost; the first stat the
  sport declares; matches played.
- **Recent results:** up to ten, player's side first, won / lost / drawn. Walkovers and similar keep today's `/me`
  wording.
- **Footer:** "Results recorded by clubs on Seazn Sports".

**What counts.** Totals, sports and results all use one filter, so they always agree. A division counts only if its
club is included, its competition is public, it is not archived, and it shows full player names. Divisions that
shorten names (the youth default) are left out, because the profile would reveal the full name. Unlisted, draft and
private competitions are left out. Quick matches do not count.

**Other people.** An opponent or partner who has turned their public name off shows as "Opponent" or "Partner".
Team names show as they are.

**Photo.** From an included club where "Show my photo publicly" is on, otherwise initials.

**Never shown:** email, date of birth, upcoming matches, suspensions, teams list, club names as listed in the sheet.

**Finding it.** Not in search engines or the sitemap; it is a link the player hands out. The chat preview shows the
card with name and sports. The page is in the visitor's language.

If nothing counts yet, the page shows the name and "No results yet".

## Constraints

- All strings in four languages. Help pages updated in the same PR; marketing checked.
- Verified at 320, 768 and 1280 with no sideways page scroll.
- Existing `/me` tests that look for sections on one long page must open the right tab, not be weakened.
- The privacy filter has tests that fail without each rule: club off, name off, private or unlisted competition,
  shortened names, under 16, link off.
- Officiating behaviour, stats calculation and the current public player page do not change.

## Left to the builder

Tables and endpoints, component split, how the tab state is held, caching (subject to rule 2), the exact random
ending, and the order of work. Suggested: `/me` first, then sharing and the public page, on one branch and one PR.

## Calls proposed by the builder, approved by the owner on 2026-12-22

Clubs joined later start off (rule 5); divisions that shorten names are left out; unlisted
competitions are left out; the page stays out of search engines; the address keeps its name after a rename.

## Settled after the builder check (2026-12-22, builder's calls)

These override the text above where they differ.

1. **Name before address.** The sheet asks for the name before the link is turned on and shows the address it will
   give. Many accounts get their display name from their email address, so the field is never filled from a name that
   matches the start of the account's email; the player types one.
2. **Opponents and partners.** Hidden only when the person explicitly turned their public name off, the rule the
   club's own public pages follow (`name-display.ts`). They then show as "Opponent" or "Partner".
   **Narrowed 2026-12-23:** on the public profile, a person known to be under 16 is withheld in the same way, whatever their
   switch says: an organiser holds that switch for them. A pair the directory import stored as a team is a pair here.
3. **Results match the totals.** The public page lists only matches that count towards the career total, newest first,
   falling back to last-updated time when undated. Walkovers that do not count are left out. `/me` keeps listing them.
4. **Result rows** read "vs X". Doubles adds the partner, team sports add the team. A club's listed name for the
   player is never shown.
5. **Turning a club's name switch off clears the club from the profile.** Turning it on again does not bring it back;
   the player includes it again.
6. **Share profile shows** only to someone with a player record on a roster. Organisers and officials without one do
   not see it.
7. **Draws.** With any draw, the headline reads won, drawn, lost ("5-6-1"). A sport that records wins but no losses
   shows wins alone.
8. **Several records in one club.** Player records only; clubs are counted once. If any of the player's records in a
   club has the public name off, that club cannot be included.
9. **Pending officiating invites** show above the tabs only. The Officiating tab needs an accepted official record.
10. **Add your photo** on the new-player screen shows only when the player is on a roster, where a photo can be kept.
11. **Account deletion** keeps the user row, so the profile is deleted explicitly in that transaction.

## Simplified (2026-12-22, owner: "don't over complicate")

This wins over everything above.

- **One switch per club.** The profile has no club list of its own. A club is on the profile when "Show my name
  publicly" is on there, and off when it is off. This replaces rules 5 and 6 and settled items 5 and 8's last sentence
  becomes: every player record in the club must have the name on.
- The share panel shows that same switch for each club, with one line: "This also shows your name on the club's public
  pages." Changing it here or in Settings is the same change.
- Storage is one table: user, address, name, on or off.

## Player / App switch (2026-12-22, owner)

Replaces "Events you run" in the top bar.

- `/me` and the console both show one two-part switch, **Player | App**, with the current side marked. "App" opens the
  organisation home; "Player" opens `/me`.
- On `/me` it shows to anyone in an organisation, viewers included. In the console it shows to anyone with a claimed
  player record, the rule today's "Player home" menu item uses.
- On phones the console keeps "Player home" in the account menu, because its bar has no room; from tablet width up the
  switch replaces that item.
- The "no matches yet" screen still offers "Events you run", to owners and admins only.

## Date of birth first (2026-12-23, owner)

A player must have given a date of birth before the link can be turned on. An unknown age is never treated as an adult's.
This replaces the last sentence of Part 2 rule 7 for the public profile.

- The profile's settings say when a date is needed: none of the player's own claimed player records has one.
- The player can give it while turning the link on. It fills only their own player records that have none, and never
  changes one an organiser entered. A date that gives no player's age (under 4 or over 110) is refused and not kept.
- If any of their records, or the date they give, makes them under 16, the existing under-16 lock applies: the link stays
  off and the organiser manages their public settings.
- One rule says what a date may be, whoever entered it: a stored year that cannot be right ("0015") counts as no date. The
  player's own date then fills their other records; one at a club that is wrong is that club's to correct.
- An under-16 date closes an open link, also where every record already says otherwise.
- The page asks the same question on every load, so a date removed later, or corrected to under 16, closes it.
- The date never appears on a public page, in an address or in a log.
