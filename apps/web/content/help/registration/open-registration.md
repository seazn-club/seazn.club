---
title: Open registration
description: Let players sign themselves up from your public page, with a fee, extra questions, a capacity and optional approval.
order: 1
related: registration/registrants, registration/registering-for-a-competition, registration/waitlist, registration/card-payments, registration/youth
---

Open a division for registration and players can enter it themselves. You get a link to share, and control over fees, capacity and who is let in. This page covers the organiser side. To see what a player sees, read [registering for a competition](/help/registration/registering-for-a-competition). To work with the people who sign up, read [managing registrants](/help/registration/registrants).

## Get the link

Open your competition and choose **Registration**. The **Settings** tab lists every division with a status: **Open now**, **Scheduled** or **Closed**.

A division that is open or scheduled shows its sign-up link under the row, with three buttons:

- **Copy** copies the link.
- **Open** opens the register page.
- **QR** shows a QR code with the line "Scan with a phone camera to open this link — print it for the club noticeboard." **Download PNG** saves it.

A competition set to **Private** has no sign-up link, and its register page does not open. Change the visibility in the competition's settings.

## Set up a division

Choose **Open settings** on a division. The settings come in five sections. Press **Save changes** when you finish.

![Part of a division's settings: Who approves entries, Allow solo sign-ups, Place-by date and the start of Open & close](/help/registration/division-settings.webp "A division's settings: Who approves entries?, Allow solo sign-ups, Place-by date and the start of Open & close")

- **Eligibility**: **Category** (Open, Men's, Women's or Mixed), **Minimum age**, **Maximum age**, **Cutoff month** and **Cutoff day**, and a **Note for entrants** that appears on the sign-up form. The cutoff is the date a player's age is counted on; with none set it is 1 January. **Who approves entries?** is **Auto-confirms** or **Manual approval**.
- **Open & close**: tick **Open for public registration**, choose the **Entrant type** (Individual, Team or Pair), and set **Opens** and **Closes** times if you want a window.
- **Capacity**: the most entries the division takes. Leave it blank and only your plan's limit applies. That limit is {{plan:entrants.per_division.max:community}} entries on Community, {{plan:entrants.per_division.max:event_pass}} on an Event Pass, {{plan:entrants.per_division.max:pro}} on Pro. Before the division starts, a new capacity above that limit is refused. If a division already holds a capacity above it, you can save other changes without touching the number, or lower it, but you cannot raise it. When the division is full, new entries join the [waitlist](/help/registration/waitlist). The division row shows how many places are taken, for example "2 of 4 registered". The sign-up page shows players a count of places only when you set a capacity, or when three or fewer places are left.
- **Money**: the **Entry fee** and how it is collected. See below.
- **Sign-up form**: **+ Add question** adds your own questions, such as shirt size or dietary needs. A question can be text, a choice from a list or a tick box, and you can make it required. Players answer on the **Details** step.

Entries that are pending, paid or confirmed all hold a place. A change to the entry fee applies to new sign-ups. An entry already submitted keeps the price it was submitted at.

With **Manual approval**, a new entry waits for you. A fee paid, by card or marked paid by you, does not approve the entry: it shows **Paid** until you press **Approve**. See [managing registrants](/help/registration/registrants) for **Approve** and **Reject**.

## Take the entry fee

Under **How is the fee collected?** choose one of two ways:

- **Pay the organiser**: the player pays you in cash or by bank transfer. The entry stays pending until you mark it paid.
- **Card payment at sign-up**: the player pays by card through Stripe when they register. This option is greyed out until you connect Stripe. See [how card entry fees flow](/help/registration/card-payments).

Write your bank details once for the whole organisation. Choose **Settings**, then **Connect**, and fill in **Cash / bank transfer instructions**. A division can use its own text in **Payment instructions for this division**. Basic formatting such as bold and links works in both.

Write `{{reference}}` wherever the player's reference number should appear, for example `Quote {{reference}} on your transfer.` Each player sees their own reference in its place, on their registration page and in their confirmation email.

A cart shows one set of instructions, taken from the first entry that has a fee: that division's text, or else your organisation's. If one entry in the cart owes money, the reference is that entry's own. If several owe money, it is the cart's.

> **Example**
> A player enters a team in **Doubles Teams** and a singles division in one cart, both paid to the organiser. The cart reference is `SZ-X9NX-PKXX`. The two entries are `SZ-X9NX-PKXX-1` and `SZ-X9NX-PKXX-2`. Both owe money, so the instructions tell the player to quote `SZ-X9NX-PKXX`. If the singles entry were free, only the team entry would owe money, and the player would quote `SZ-X9NX-PKXX-1`.

## Sign-ups after the division starts

A division you have started keeps taking sign-ups while **Open for public registration** is ticked and its **Closes** time has not passed. Under **Closes** the settings then say how a late sign-up joins, and saving asks **Keep sign-ups open on a started division?** with the closing date. Choose **Keep sign-ups open**, or **Cancel** and untick the box or set the **Closes** time.

What a late sign-up gets depends on the format:

| Format | A sign-up after Start |
|---|---|
| League or group stage that is the division's first stage | Waits until you press **Add to the table**, which writes the catch-up matches |
| Knockout, double elimination, stepladder or page playoff that is the first stage | Needs a free place in the draw, which you give with **Add to bracket**. With no free place they cannot play |
| Swiss that is the first stage | Joins from the next round. With no round left, they play only if you add one |
| Americano and Mexicano, and a ladder | Joins part-way through, with nothing for you to add |

A division takes no new sign-ups once it is finished, or once every stage that could seat one is over or takes its places from an earlier stage. Saving with sign-ups open is then refused: "This division has already started and can't take new entries. Turn sign-ups off, or set a closing date that has passed." The sign-up page says the event has started and is not taking entries.

The sign-up page tells players the event has started before they pay. Until you add them, their registration page says "You're registered and paid. The organiser will add your team to the table." (or the wording for their format) instead of "You're in". How each format takes a late player is set out in [a division's life](/help/divisions/lifecycle).

## Allow solo sign-ups

On a team division, tick **Allow solo sign-ups** under **Eligibility**. Players with no team can then choose **Sign up solo**, and you place them on a team later. A player who signs themselves up solo gives their date of birth, in every division. Two more settings appear:

- **Solo sign-up fee** under **Money**. Leave it empty to charge the team fee, or set 0 to let solo players in free. On a card division the fee must be 0 or at least 1.00.
- **Place-by date** under **Eligibility**. A solo sign-up still without a team after this date is withdrawn. A fee paid by card is refunded automatically. If the player paid you directly, you give the money back yourself. Leave the date empty and the division's **Closes** time is used.

A solo sign-up takes no team place, so it never joins the waiting list. It is counted against a pool of its own: the player places left on the teams your capacity allows. When that pool is full, the player sees "This division's solo sign-up pool is full" and the sign-up is refused. With no limit at all the pool is never full.

To place the waiting players, see [managing registrants](/help/registration/registrants).

## Privacy consent

Every registrant ticks a required box agreeing that your organisation and Seazn Sports store and process the form details to run the competition. The form does not submit without it, and the box links to the Privacy Policy. A second box, for photos and video, is optional.

## Linking an entry to an account

Registration never needs an account. On the first step every player sees a tick box, **I'm one of the players**, signed in or not. Ticking it asks for their date of birth and puts them in as player 1 on the entry. With several entries in the cart, they choose which entries are theirs. On a team entry they are asked **Which player are you?**

If they are also signed in and an adult, the entry is linked to their account's player record. The one exception is a parent whose account holds their child's record: the parent's own entry gets a separate record. In a division played online the entry stays on the account's record, because the board finds a player by their account. A player under 18 is never linked this way. A parent entering two children should leave the box unticked, so each child keeps a separate record.

## How a player keeps one record

Players who speak for themselves always give their date of birth: a player who ticks **I'm one of the players**, signs up solo or opens a join link. The form says why: to check age rules, and to keep all their matches on one profile. A teammate that a captain types in needs one only when the division has an age limit. A date that gives an age under 4 or over 110 is refused, so a slip in the year is caught on the form.

When an entry is not linked to an account, the player's email address finds the record you already have:

- **The same date of birth.** The entry goes on that record, even under a shorter or different name. When twins share an address and a date, the name decides between their two records.
- **Two different dates.** They are two people who share an address, such as a parent and a child, and the entry gets a record of its own.
- **No date on the record.** The entry goes on it, and the record takes the date the entry gives. A record that somebody has claimed takes a date only from its own player, and a child's entry never goes on it.
- **No date on the entry.** The entry goes on the record when only one record has that address. When several have it, the entry gets a new one.

Two players on one entry are two people, even with one email address and one date of birth, such as twins. Only the same name with the same date counts as one player typed twice.

When a player joins a team and corrects the date their captain typed, the player record that entry made is corrected too. A record you already had keeps its date, and the player gets a record of their own.

If you still end up with two records for one person, [merge them](/help/players/merge-players).

## Under-18 divisions

A division with a **Maximum age** below 18 is a youth division. It asks for guardian consent and shortens players' names on public pages. Read [youth divisions and privacy](/help/registration/youth).
