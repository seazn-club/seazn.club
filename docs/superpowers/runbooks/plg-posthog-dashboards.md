# PLG PostHog dashboards

## 1. Activation funnel
Steps (event names): funnel_draft_created → funnel_claimed →
competition_created → competition_made_public → result_entered (★ north-star).
Breakdown by organization group. Target: % reaching result_entered.

## 1b. The /start setup, step by step
Steps: start_step_viewed (breakdown by `step`: sport → size → date → email → sent). Browser events, so only visitors who
accepted cookies count, from the step on screen when they accept: a visitor who accepts on `date` has no `sport` or `size`, so
do not read the first step as the number of starts. `sent` closes the funnel for the same visitor: funnel_draft_created is
sent by the server under its own id (`funnel:<draft>`) and does not join it.

Which campaign: break funnel_draft_created and funnel_claimed down by utm_source, utm_medium, utm_campaign, utm_content or
utm_term. They are the first campaign of the visit, and only for a visitor who accepted cookies; "none" is everyone else, not
only direct traffic. A visit here is one browser tab: the same person in a second tab, or the next day, has a new first campaign.
A tag that looks like an email address is dropped, here and on PostHog's own `utm_*` properties (`[email]` in its addresses).

Rolling back past the release that added the tags: a draft saved with them has a `utm` field in its payload, which the older
server refuses. It then treats that visitor's link as dead and skips their reminder. Before the rollback, run:

    update funnel_drafts set payload = payload - 'utm' where payload ? 'utm';

## 2. K-factor panel
- attribution_clicked / active org (surface: badge|embed)
- share_fired / public page view (channel: native|whatsapp|copy)
- player_started_own_org / player_account_created  (loop #1 rate)
Watch these, not signup counts.
