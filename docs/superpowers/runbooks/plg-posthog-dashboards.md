# PLG PostHog dashboards

## 1. Activation funnel
Steps (event names): funnel_draft_created → funnel_claimed →
competition_created → competition_made_public → result_entered (★ north-star).
Breakdown by organization group. Target: % reaching result_entered.

## 1b. The /start setup, step by step
Steps: start_step_viewed (breakdown by `step`: sport → size → date → email → sent). Browser events, so only visitors who
accepted cookies count, and a step already on screen when they accept is missing. `sent` closes the funnel for the same
visitor: funnel_draft_created is sent by the server under its own id (`funnel:<draft>`) and does not join it.

Which campaign: break funnel_draft_created and funnel_claimed down by utm_source, utm_medium, utm_campaign, utm_content or
utm_term. They are the first campaign of the visit, and only for a visitor who accepted cookies; "none" is everyone else, not
only direct traffic.

## 2. K-factor panel
- attribution_clicked / active org (surface: badge|embed)
- share_fired / public page view (channel: native|whatsapp|copy)
- player_started_own_org / player_account_created  (loop #1 rate)
Watch these, not signup counts.
