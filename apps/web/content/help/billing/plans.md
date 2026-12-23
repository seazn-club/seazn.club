---
title: Plans at a glance
description: Community is free. An Event Pass lifts one competition for a set time. Pro lifts every competition in your organisation.
order: 1
related: billing/change-plan, billing/event-pass, billing/downgrade, billing/groups
---

Every plan runs the same product. Scoring, scheduling, remote scoring from any phone, Match Day, the TV slideshow and court screens, and live streaming from an Android phone work on all of them, Community included. A plan sets your limits and adds features on top. Prices are on the [pricing page](/pricing), in your currency.

## See your plan

Open **Settings** and choose **Plan & Billing**.

- The card at the top names your plan and its status, and shows what **You pay**. For the person who pays, it also shows the **Next charge** with its date, the **Card** on file and how many organisations are **On this bill**, and offers the one action your plan needs next, such as **Change plan** or **Add a card**.
- **Usage** has five bars: active competitions, public dashboards, team members, teams and clubs, each against your plan's limit. A bar shows how many you use of the limit, or "no limit" when your plan has none, and turns amber when it is nearly full. **Manage credits** under the bars opens your credits.
- On Community, the person who pays for the organisation also sees **Upgrade to Pro**, with the two plans side by side.

![The Upgrade to Pro section on Plan & Billing: a Community card with ticks for what it includes and crosses for branded exports, theme colour and live scores updating instantly, and a Pro card with a Yearly and a Monthly price tile, each with its own Start free trial button, above the list of what Pro adds.](/help/billing/plans-upgrade.webp "What a Community organisation's payer sees on Plan & Billing.")

## The limits

| | Community | Pro |
| --- | --- | --- |
| Active competitions | {{plan:competitions.max_active:community}} | No limit |
| Divisions in a competition | {{plan:divisions.per_competition.max:community}} | {{plan:divisions.per_competition.max:pro}} |
| Teams or players per division | {{plan:entrants.per_division.max:community}} | {{plan:entrants.per_division.max:pro}} |
| Team members | {{plan:members.max:community}} | {{plan:members.max:pro}} |
| Public dashboards | {{plan:dashboard.public.max:community}} | {{plan:dashboard.public.max:pro}} |
| Teams | {{plan:teams.max:community}} | {{plan:teams.max:pro}} |
| Clubs | {{plan:clubs.max:community}} | {{plan:clubs.max:pro}} |
| Organisations on one bill | {{plan:orgs.max_owned:community}} | {{plan:orgs.max_owned:pro}} |
| AI credits a month | {{plan:ai.credits.monthly:community}} | {{plan:ai.credits.monthly:pro}} |
| Free Seazn credits a month | {{plan:streaming.credits.monthly:community}} | {{plan:streaming.credits.monthly:pro}} |

A competition stops counting as active once you mark it completed or archive it. A competition covered by an [Event Pass](/help/billing/event-pass) does not count either, until the pass ends. If one of its divisions is still under way then, it stays out of the count for up to {{pass:underway}} longer.

When you reach a limit, adding one more is refused. Public dashboards are the exception: a competition you create as public past that limit is created private instead. Nothing you already have is removed.

Streaming has one more limit: how many courts your organisation can stream at the same time, {{plan:streaming.courts_at_once.max:community}} on Community and {{plan:streaming.courts_at_once.max:pro}} on Pro. A competition with a live Event Pass streams up to {{plan:streaming.courts_at_once.max:event_pass}} courts at once. A stream sent from OBS does not count. See [How many courts stream at once](/help/scheduling/match-day-stream).

## Community, the free plan

Community is free, with no card. It runs up to {{plan:competitions.max_active:community}} active competitions, each with up to {{plan:divisions.per_competition.max:community}} divisions and {{plan:entrants.per_division.max:community}} teams or players per division, and up to {{plan:members.max:community}} team members. You can run real competitions on it, take entry fees by card or offline, put your logo on your public pages and export plain PDF and spreadsheet files.

{{#onsale event_pass}}
## Event Pass, for one competition

An Event Pass is a one-time payment that lifts **one competition** for {{pass:window}}, counted from its first match. It raises that competition to **{{plan:divisions.per_competition.max:event_pass}} divisions**, with teams or players per division up to {{plan:entrants.per_division.max:event_pass}}, and adds most of Pro's features to it. There is no subscription.

Buying a pass also adds a one-time top-up of AI credits to your organisation, and a one-time batch of Seazn credits. You can spend them on any competition until the pass ends. What is left then expires. The amounts are on the [pricing page](/pricing). See [the Event Pass](/help/billing/event-pass).

A pass ends {{pass:window}} after the competition's first match, and never later than {{pass:stop}} after you buy it. Marking the competition completed leaves it as it is. A new competition needs its own pass. See [when an Event Pass ends](/help/billing/event-pass-ends).

{{/onsale}}
## Pro, for every competition

Pro lifts every competition in your organisation to {{plan:divisions.per_competition.max:pro}} divisions, with teams or players per division up to {{plan:entrants.per_division.max:pro}}. It has no limit on active competitions and allows up to {{plan:members.max:pro}} team members. It adds:

- your brand colour on public pages and the slideshow
- branded PDF and spreadsheet exports, and [public player cards](/help/players/player-stats-and-photo#your-public-player-card). A player's own [public profile](/help/players/share-your-profile) is free on every plan
- live scores that update instantly on the public pages, and a slideshow and court screens that update the moment a score is entered
- advanced formats, such as ladders and americano
- sponsor tiers and online sponsor invoices
- automatic officials assignment, automatic suspension tracking and auto-drafted result posts
- career stats across competitions, embeds and read-only API keys

An organisation that has not had a trial starts Pro with a 14-day free trial. See [start, switch or cancel Pro](/help/billing/change-plan).

## When Pro is not enough

Two things no plan sells are switched on by our team for one organisation: an API key that can write, and no "Powered by Seazn Sports" line on your public pages. The [pricing page](/pricing) has a **Talk to us** link below the plans for these, and for anything else Pro does not cover. You can also [contact us](/contact?topic=other) directly.

## Several organisations on one bill

One subscription can pay for several organisations, with one card and one invoice. Every organisation on the bill runs on the bill's plan. See [billing groups](/help/billing/groups) and, when the bill is full, [add-ons](/help/billing/add-ons).

## When a sale is running

A sale takes a percentage off one product for a while. It applies on its own at checkout: there is no code to enter, the price shown on the buy screens is the price you pay, and a checkout that carries the sale has no promotion-code box. The prices in these guides are list prices.

A sale on Pro is for a billing group that has never had Pro. A group that has had Pro before, even only a free trial, may still see the sale on the pricing page, but it pays the usual price and its checkout keeps the box. The discount starts with the invoice at the end of the free trial and covers the payments the sale names: the first payment, the first few monthly payments, or a yearly payer's whole first year. Every renewal after that is at the full price. See [start, switch or cancel Pro](/help/billing/change-plan).

A sale on Seazn credit packs is for every buyer, and the discount comes off the pack's total. See [Seazn credits](/help/billing/match-credits#buy-a-pack).

{{#onsale event_pass}}
A sale on the Event Pass is for every buyer too. See [buy an Event Pass](/help/billing/buy-an-event-pass#paying).
{{/onsale}}
## The platform fee on entry fees

Taking entry fees is free on every plan. What your plan changes is the fee we keep from each entry paid by card:

| Plan | Platform fee |
| --- | --- |
| Community | {{plan:registration.fee_bps:community}}% |
{{#onsale event_pass}}
| Event Pass | {{plan:registration.fee_bps:event_pass}}% |
{{/onsale}}
| Pro | {{plan:registration.fee_bps:pro}}% |

{{#onsale event_pass}}
The Event Pass row is for the competition a pass covers.
{{/onsale}}
You pay Stripe's card processing fee on top of this platform fee, taken from your payout after each payment, exactly as Stripe charges it. Once a competition takes its first paid entry, its rate is locked for that competition. See [the entry-fee rate locks when sales start](/help/billing/groups#the-entry-fee-rate-locks-when-sales-start) and [how card entry fees flow](/help/registration/card-payments).

{{#onsale event_pass}}
> **Example**
> Riverside Racquets is on Community and runs Autumn Open and Club Championship. **Usage** shows **Active competitions 2 of {{plan:competitions.max_active:community}}**. They buy an Event Pass for Autumn Open, and the count drops to 1, because a competition with a pass does not count while the pass lasts. They can now create more competitions until **Usage** is back at the limit. Creating one more after that is refused until they finish or archive one. When the pass ends, Autumn Open counts again. If one of its divisions is still under way then, it stays out of the count for up to {{pass:underway}} longer.
{{/onsale}}
