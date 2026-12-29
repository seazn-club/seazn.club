---
title: Device links
seoTitle: QR code volunteer match scoring without login
description: Give any phone a link that scores one match, with no account and no app. It works until the match is finalized or cancelled, or its result moves the competition on.
order: 3
related: scoring/scorer-sheets, scoring/scorer-role, scoring/corrections
---

A **device link** turns a phone or tablet into the scorer for exactly one match. The person holding it needs no account and installs nothing.

## Hand one over

1. Open the fixture and choose **Remote scoring**.
2. Press **Create scoring link**. You get a QR code and the link as text. It works at once.
3. Show it to whoever is at the court, or press **Copy link**.

The phone opens a card headed **Check the match before you start**, with both names. When they are the right players, the holder presses **Start match** and scores on the same pad you use.

Cricket, badminton, football, tennis, field hockey, ice hockey, chess, carrom and **Any other game** on a phone fill the screen instead, with both names, the match rules and **Start match**. Cricket then asks for the toss, the openers and the first bowler, one question at a time, tennis asks who serves first, and carrom asks who breaks first. See [cricket on a phone](/help/sports/cricket#on-a-phone), [badminton on a phone](/help/sports/badminton#on-a-phone), [football on a phone](/help/sports/football#on-a-phone), [tennis on a phone](/help/sports/tennis#on-a-phone), [field hockey on a phone](/help/sports/hockey#on-a-phone), [ice hockey on a phone](/help/sports/icehockey#on-a-phone), [chess on a phone](/help/sports/chess#on-a-phone), [carrom on a phone](/help/sports/carrom#on-a-phone) and [any other sport on a phone](/help/sports/generic#on-a-phone).

On a computer, the page for those sports has a **Phone View** button, in a quick match too. It opens the same match in a new tab, on a screen the size of a phone.

On an Android phone the page also offers **Open in app**, which opens the same match in the Seazn Sports Mobile App. Nothing has to be installed to score in the browser. An Americano or Mexicano match has no **Open in app** button: score it in the browser.

Come back to the panel later and it reads "A scoring link is live for this match until it is over", with **Show QR**, **Revoke** and **Revoke & reissue**. **Show QR** shows the same code every time, so a QR you printed on a [scorer sheet](/help/scoring/scorer-sheets) keeps working.

## What the holder can do

- Score that one match, with the same pad, [detail levels](/help/scoring/fidelity) and [player credits](/help/scoring/attribution) you have.
- Void the link's own entries with the pad button **Void my last entry**, until the result moves the competition on. The phone pad for cricket, badminton, football, tennis, field hockey, ice hockey, chess, carrom and **Any other game** also has an **Undo** key, for what was recorded on that phone. When **Undo** is greyed, because the newest entry was made on another phone with the same link or is the start of the match, press the clock at the top right, then **Void my last entry**. A link cannot void an organiser's entry or one made through a different link. See [fixing a mistake](/help/scoring/corrections).

On a phone, the arrow at the top left of the cricket, badminton, football, tennis, field hockey, ice hockey, chess, carrom or **Any other game** pad goes to the match's start screen, with **Continue scoring** and, unless the competition is private, a link to the match's public page.

What the holder cannot do:

- **Finalize.** The **Finalize result** button is on the console, which a device link does not open, so the holder has no way to finalize. A sport that records the result as a score (generic, for example) decides the match when the holder enters the final score.
- **Open another match.** A link only opens its own match. Used for another match, it is refused (the API answers that the link is for a different fixture).
- **See or change anything else** in the competition.

## If the players change while the link is open

An americano or mexicano round can be drawn again while a phone is already open on it, and a knockout match gets another player when an earlier result is corrected. The scoring page that the link opens never records a score for players it did not show. When you come back to the page, or press **Start match** or score, it loads the new names without a reload and says "The players in this match have changed. Check the names before you score." If something you did could not be saved for that reason, the message says so. If it was a score, you enter it again. The message stays until you press **Got it**.

The organiser's console does the same. A lineup or a match format you had not saved is still there, unless that side no longer plays the match, and then the message says whose lineup is gone. If the match itself has gone, because its round was undone, the console you have open says that it no longer exists.

The **Remote scoring** panel on the match page follows the same rule, and so does **Court tools** → **Scoring QR** on Match Day. If a round is drawn again while the panel is open and you then press **Revoke** or **Revoke & reissue**, the button acts on the link the court has now, but the panel never shows a QR or "A scoring link is live" under the old names. It says "The players in this match have changed. Check the names before you score." and the page loads the new match, where the panel shows the link as it is now. If the panel finds that its match is gone, it says "This match or its scoring link no longer exists. Reload the page." with no buttons.

## When a link stops working

A link works until the match is finalized or cancelled, or its result moves the competition on. There is no daily cut-off. It stops when:

- **The match is over.** Once it is finalized or cancelled, the phone shows the result with no controls.
- **The result moves the competition on.** In a knockout that is the moment the result is entered, because the winner goes straight into the next match. After that the link is refused with "This result has already moved the competition on", and corrections are the organiser's, from the console. In Swiss the same happens when the next round is paired, in a mexicano when the next round is drawn, and in any format when the stage is completed.
- **You revoke it.** If a sheet is lost or the link reached the wrong person, choose **Revoke & reissue**: it switches the old link off and makes a new one. **Revoke** switches it off with no replacement. The old QR answers "This scoring link was revoked. Ask the organiser for a fresh link." on its next tap. If an entry was still waiting to be sent, the same screen says so. The entry stays on that phone and is sent when the phone opens the match again with a fresh link, so do not enter it yourself in the meantime.
- **The match is deleted.** **Rebuild fixtures** deletes every match in the stage and makes new ones, so every link and printed QR for that stage stops working. The rebuild dialog warns you first. Deleting the stage, undoing the step that generated its matches, or a Swiss round losing a board when the number of players changes does the same to those matches' links.

> **Example**
> A knockout of four, generic scoring. You give Court 3's phone the link for the first semi-final. They enter 2-1, the match is decided, and the winner is placed in the final. They notice a mistake and try to void it: the link is refused. You open the match in the console and correct it there.

## Common questions

**Device link or official?** An [official](/help/scoring/scorer-role) has an account and can score every match they accept. A device link is one match and no setup, for the volunteer at Court 3.

**Is the QR on a court screen a device link?** It scores one match on the same pad, with rules of its own: it stops working as soon as the match is decided, and it cannot record an ending such as a walkover. See [put a court on a TV](/help/sharing/court-screens).

**Two phones scanned the same QR.** Two phones that scanned the same QR share one link, so either can void the other's entries, and both can score. If they tap at the same moment both taps land. See [score conflicts](/help/scoring/conflicts). Keep to one phone for each match.

**What if the court has no signal?** The pad queues entries. See [scoring without signal](/help/scoring/offline-scoring) and [remote and offline scoring](/product/remote-scoring).
