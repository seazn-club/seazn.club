---
title: The Event Pass
description: What an Event Pass changes for one competition for a limited time: bigger limits, Pro features and a lower entry-fee rate. It is not a subscription.
order: 8
related: billing/buy-an-event-pass, billing/event-pass-ends, billing/plans, billing/change-plan
---

An **Event Pass** upgrades one competition for {{pass:window}}, counted from its first match. It is not a subscription. It suits the event that comes round once or twice a year: the club championship, a fundraiser, a school sports day. A pass always ends within {{pass:stop}} of the day it was bought. See [when an Event Pass ends](/help/billing/event-pass-ends).

{{#onsale event_pass}}
A pass costs {{price:event_pass}} in dollars, euros, pounds and rupees, and you pay in your billing currency. The price is also on the [pricing page](/pricing) and on the competition's upgrade page. These are list prices: during a sale on the Event Pass, the upgrade page shows the lower price you pay, and the checkout charges it.
{{/onsale}}

## What changes for the competition

An Event Pass is built for one big event: more divisions and bigger draws than Pro, for {{pass:window}}.

The pass raises its competition to **{{plan:divisions.per_competition.max:event_pass}} divisions**, with teams or players per division up to {{plan:entrants.per_division.max:event_pass}}.

| | Community | Event Pass | Pro |
| --- | --- | --- | --- |
| Divisions in this competition | {{plan:divisions.per_competition.max:community}} | {{plan:divisions.per_competition.max:event_pass}} | {{plan:divisions.per_competition.max:pro}} |
| Teams or players per division | {{plan:entrants.per_division.max:community}} | {{plan:entrants.per_division.max:event_pass}} | {{plan:entrants.per_division.max:pro}} |
| Platform fee on card entry fees | {{plan:registration.fee_bps:community}}% | {{plan:registration.fee_bps:event_pass}}% | {{plan:registration.fee_bps:pro}}% |
| Applies to | Every competition | This competition | Every competition |

The pass also adds, for that competition only:

- advanced formats, such as ladders and americano
- live scores that update instantly on the public pages, and a slideshow and court screens that update the moment a score is entered
- branded PDF and spreadsheet exports
- [public player cards](/help/players/player-stats-and-photo#your-public-player-card)
- sponsor tiers and online sponsor invoices

It also turns on career stats across its divisions, automatic officials assignment, automatic suspension tracking, embeds and auto-drafted result posts. The upgrade page shows the comparison above.

The pass's lower platform fee applies to entries paid by card while the pass applies. If the competition takes its first paid card entry while the pass applies, its platform fee is locked at the pass's rate for every later entry, even after the pass ends. If it took a paid card entry before you bought the pass, its platform fee stays locked at the rate that first entry was charged. After the pass ends, a competition with no paid card entry yet follows your plan's rate.

![The What changes for this competition table: rows for divisions, teams or players per division, platform fee, advanced formats, slideshow, court screens, screens update instantly, live scores update instantly, branded exports, public player cards and sponsor tiers, with columns Free, Event Pass and Pro, and an Applies to row reading Every competition, This competition, Every competition.](/help/billing/pass-compare.webp "The comparison on a competition's upgrade page. The Event Pass column is the one the pass gives.")

## What else you get

- **A free slot.** A competition with a pass does not count against your active-competition limit until the pass ends. If one of its divisions is still under way then, it stays out of the count for up to {{pass:underway}} longer.
- **With an Event Pass: unlimited streams to your own channel (YouTube).** A match on this competition that streams to a channel you connected, or to a stream key you added, spends no Seazn credit. A match streamed to Seazn Hosted still spends one credit. See [Seazn credits](/help/billing/match-credits).
- **One-time credits.** An Event Pass adds a one-time top-up of AI credits to your organisation, and a one-time batch of Seazn credits. You can spend them on any competition until the pass ends. What is left then expires.{{#onsale event_pass}} The amounts are on the [pricing page](/pricing).{{/onsale}}

## What it does not include

- Your brand colour on public pages. That stays on Pro.
- API access.
- Anything outside this competition. Your other competitions stay on your plan.

## Where you see it

{{#onsale event_pass}}
On Community, the pass is offered:

- on the competition's overview, as the **Event Pass** button, with the price
- on the competition's settings page
- on **Plan & Billing**, under **Event Pass**, with a button for each competition that can take one

{{/onsale}}
Once a competition holds a pass, its overview shows **Event Pass active** with the date the pass ends, and the pass is listed on **Plan & Billing** under **Event Pass purchases**.

On Pro, a competition with a pass gets whichever number is higher, the pass's or your plan's, on each limit. A pass never lowers a limit your plan already gives you.

{{#onsale event_pass}}
On Pro, the pass is offered for one competition when it raises something Pro caps or charges for: the divisions a competition can hold ({{plan:divisions.per_competition.max:event_pass}} with a pass, {{plan:divisions.per_competition.max:pro}} on Pro), the teams or players per division ({{plan:entrants.per_division.max:event_pass}} with a pass, {{plan:entrants.per_division.max:pro}} on Pro), the courts you can stream at the same time ({{plan:streaming.courts_at_once.max:event_pass}} with a pass, {{plan:streaming.courts_at_once.max:pro}} on Pro), streams to your own channel (with a pass they spend no Seazn credit; on Pro each one still spends one) and the platform fee on card entries ({{plan:registration.fee_bps:event_pass}}% with a pass, {{plan:registration.fee_bps:pro}}% on Pro). Where the pass raises none of these, nothing is offered. The upgrade page then says **Your Pro plan already covers this competition, apart from the limits it caps — the Event Pass below raises those.** Its comparison still lists every row, with your plan's column beside the pass's, and under it the page says **Where your plan is already higher, your plan's number applies — buying a pass never lowers a limit you have.**

On **Plan & Billing**, under **Event Pass**, an owner on Pro whose organisation is on its own bill is shown a line naming only what the pass raises for your plan, and an **Add a pass** button for each competition that can take one. An owner whose organisation is covered by someone else's bill is shown no offer there; the passes the organisation already bought stay listed.
{{/onsale}}

## One pass, one competition

A competition holds one pass, and a second cannot be added to it. A pass stays with its competition: you can rename the competition and the pass goes with it. A new competition, even the next edition of the same event, needs its own pass.

> **Example**
> Riverside Racquets is on Community. Autumn Open already has {{plan:divisions.per_competition.max:community}} divisions, and adding one more is refused. Autumn Open then holds an Event Pass. Now the club can add divisions up to {{plan:divisions.per_competition.max:event_pass}}, and **Usage** on **Plan & Billing** counts one active competition fewer. Spring Ladder, in the same organisation, still stops at {{plan:divisions.per_competition.max:community}} divisions.
