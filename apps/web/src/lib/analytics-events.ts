/**
 * Canonical PostHog event names, shared by the client tracker (lib/analytics)
 * and the server capture path (lib/posthog-server). No imports here so both
 * runtimes can pull it in freely.
 *
 * Funnels these power:
 *  - Activation (feature 1): signup → onboarding → COMPETITION_CREATED →
 *    DIVISION_CREATED → RESULT_ENTERED (the true "aha": a live scoreline)
 *  - Revenue (feature 2): PRICING_VIEWED / BILLING_VIEWED → CHECKOUT_STARTED
 *    → SUBSCRIPTION_STARTED (or PAYMENT_FAILED / SUBSCRIPTION_CANCELED)
 */
export const EVENTS = {
  /** An account signed in for the first time (server, from `createSession`): once per account, never for a staff
   *  impersonation. No properties; the distinct id is the user id. The two events below are not sent under one either. */
  USER_SIGNED_UP: "user_signed_up",
  /** An organization was created (server, `createOrgForUser`, after the commit), on the org's group. Carries { source }:
   *  "manual" when the person named it, "auto" when it was provisioned for them (first sign-in, or a funnel claim's
   *  template name). Never the org's name. */
  ORGANIZATION_CREATED: "organization_created",
  /** The first-run wizard was marked done for the first time (server, `markOnboardingDone`), by finishing it or by
   *  reaching the dashboard. No properties. */
  ONBOARDING_COMPLETED: "onboarding_completed",
  /** Pilot landing page (/<lang>/pilot/<sport>): a visitor pressed Sign up free. Carries { sport, placement: "hero" | "closing" }. */
  PILOT_SIGNUP_CLICKED: "pilot_signup_clicked",
  /** The same page: a visitor followed the affiliate kit link under the hero buttons. Carries { sport }. */
  PILOT_KIT_CLICKED: "pilot_kit_clicked",
  /** "Alternative to" page (/<lang>/alternative/<tool>): the page was opened. Carries { tool }: the product it compares us with. */
  ALTERNATIVE_VIEWED: "alternative_viewed",
  /** The same page: a visitor pressed Sign up free. Carries { tool, placement: "hero" | "closing" }. */
  ALTERNATIVE_SIGNUP_CLICKED: "alternative_signup_clicked",
  /** The home page: a visitor followed the promotion pill above the headline (staff write it on /admin/settings). Carries { link }: the
   *  address it led to, which tells one promotion from the next. */
  HOME_PROMO_CLICKED: "home_promo_clicked",
  PRICING_VIEWED: "pricing_viewed",
  BILLING_VIEWED: "billing_viewed",
  CHECKOUT_STARTED: "checkout_started",
  // Start-a-competition funnel (v3/07 §6): draft-created → claimed, then
  // COMPETITION_CREATED continues into the activation funnel below.
  // Both carry { sport, entrants } and, when the visitor accepted cookies and arrived from a campaign link, its utm_source,
  // utm_medium, utm_campaign, utm_content and utm_term (lib/utm.ts).
  FUNNEL_DRAFT_CREATED: "funnel_draft_created",
  FUNNEL_CLAIMED: "funnel_claimed",
  /** The /start setup (client): a step came on screen, the one landed on and `sent` included; Back and forward again is a new
   *  view. Carries { step: "sport" | "size" | "date" | "email" | "sent", sport, format, entrants } as they stand at that
   *  moment, `sport` the catalogue name the two events above carry; never the event's name, an address, the reference or a
   *  free tool's names. Sent only for a visitor who has accepted cookies: the step on screen at the Accept is sent
   *  then, the steps before it never. */
  START_STEP_VIEWED: "start_step_viewed",
  COMPETITION_CREATED: "competition_created",
  DIVISION_CREATED: "division_created",
  SCHEDULE_GENERATED: "schedule_generated",
  REGISTRATION_SUBMITTED: "registration_submitted",
  COMPETITION_STARTED: "competition_started",
  RESULT_ENTERED: "result_entered",
  COMPETITION_COMPLETED: "competition_completed",
  SUBSCRIPTION_STARTED: "subscription_started",
  SUBSCRIPTION_CANCELED: "subscription_canceled",
  PAYMENT_FAILED: "payment_failed",
  // In-app billing management (v3/11) — the portal-replacement surface.
  // `BILLING_PLAN_CHANGED` lived here and was never emitted: the plan-change
  // surface it belonged to was retired in #805, and the constant outlived it.
  // Dropped 2026-09-20 on the owner's ruling — there is no production traffic
  // and no PostHog history yet, so nothing is keyed on `billing_plan_changed`
  // and keeping it only preserves a name for an event the product does not
  // send. Re-add it with its emitter, not ahead of one.
  BILLING_CARD_ADDED: "billing_card_added",
  BILLING_INTERVAL_CHANGED: "billing_interval_changed",
  SUBSCRIPTION_CANCEL_SCHEDULED: "subscription_cancel_scheduled",
  SUBSCRIPTION_RESUMED: "subscription_resumed",
  // PLG growth loops (2026-07-17 plan) — distribution.
  ATTRIBUTION_CLICKED: "attribution_clicked",
  SHARE_FIRED: "share_fired",
  PLAYER_STARTED_OWN_ORG: "player_started_own_org",
  COMPETITION_MADE_PUBLIC: "competition_made_public",
  EMBED_RENDERED: "embed_rendered",
  /** A public org profile was rendered. Distribution baseline (entitlements
   *  v18 item 0) — server-sent with no cookie consent; counts page renders (cache fills), not visitors. */
  PUBLIC_PROFILE_VIEWED: "public_profile_viewed",
  /** An auto-draft was GENERATED. Distinct from post_published{auto:true},
   *  which only fires once a human publishes that draft. */
  POST_AUTO_DRAFTED: "post_auto_drafted",
  /** Pricing page: visitor opened the hidden Pro Plus offer. */
  PRICING_PLUS_REVEALED: "pricing_plus_revealed",
  // Org news (SPEC-2) — composer + publish (server-side) and the public share
  // loop (client-side). post_published carries { kind, auto } so the funnel can
  // split organiser-authored from one-tap auto-draft publishes.
  POST_CREATED: "post_created",
  POST_PUBLISHED: "post_published",
  POST_SHARED: "post_shared",
  POST_CARD_DOWNLOADED: "post_card_downloaded",
  /** Spectator surface: a match poster (the 1080×1350 Option A PNG) was
   *  downloaded from a public match page. The SAME share loop POST_SHARED
   *  measures for news, on the surface a spectator actually lands on — carries
   *  { variant } so an upcoming/live/result split is visible without a join. */
  MATCH_POSTER_DOWNLOADED: "match_poster_downloaded",
  /** v4 AI Schedule Architect (design/v4/00 §5): one metered architect run —
   *  fired on success AND on a 422 AI_PLAN_FAILED so refused spend is visible. */
  AI_PLAN_RUN: "ai_plan_run",
  /** v4 brief step (design/v4/03 §5): organiser tapped a pre-flight warn row's
   *  deep link to go fix a data gap (no windows, no officials, …) before running. */
  AI_PREFLIGHT_GAP_FIXED: "ai_preflight_gap_fixed",
  /** v4 apply step (design/v4/02 §6): organiser discarded a verified proposal
   *  from the apply step instead of applying it — the abandon signal for the run. */
  AI_PLAN_DISCARDED: "ai_plan_discarded",
  /** v4 Task 16 repair nudges: the board's client-derived amber banner became
   *  visible over the grid — fired ONCE per board load when it first shows, so a
   *  disrupted schedule (a blackout, a removed court, a postponed match holding a
   *  slot) is a visible re-entry signal into the architect. */
  AI_REPAIR_NUDGE_SHOWN: "ai_repair_nudge_shown",
  /** v4 Task 16: organiser tapped the nudge's "Fix with AI" CTA, deep-linking
   *  into the console pre-armed in repair mode + the disrupted scope. */
  AI_REPAIR_NUDGE_CLICKED: "ai_repair_nudge_clicked",
  /** Scorer sheets: an organiser printed a day's scorer sheets (the export
   *  route, server-side, only once the PDF is built — a refusal prints nothing
   *  and counts nothing). Carries { competition_id, date, fixture_count,
   *  court_count, courtless_count }; never a token, URL or link id, because
   *  every card's QR is a live scoring credential. */
  SCORER_SHEETS_PRINTED: "scorer_sheets_printed",
  /** Quick match (pre-flight D11): a guest created a quick match. The ONE event the quick match system org sends —
   *  `captureServer` drops every organizer event for that org. Carries { quick_match_id, sport_key, variant_key, kind,
   *  format, sides, plays }; never the match's name, the guest's email or the home token. */
  QUICK_MATCH_CREATED: "quick_match_created",
  /** Quick match (plan 3 pre-flight D10): a signed-in person kept a quick match, one event per match saved. Sent for the
   *  system org beside `QUICK_MATCH_CREATED`, so the two make the funnel. Carries { quick_match_id, via: "button" |
   *  "email" }; never the match's name, an address or the home token. */
  QUICK_MATCH_SAVED: "quick_match_saved",
  /** A quick match fixture got its first result: the quick match system org's `result_entered`, under its own name so it
   *  never joins a club's funnel. Carries { quick_match_id, sport_key, status, fixture_id, source }: what
   *  `result_entered` carries, plus the id the other quick match events join on. */
  QUICK_MATCH_SCORED: "quick_match_scored",
  /** Quick match (controller ruling 2026-11-12, for /admin/quick-matches): a quick match was hard-deleted, which leaves no row,
   *  so this is the only record of it. One event per match deleted, by its saver's Delete (`via: "saver"`), staff's
   *  (`via: "staff"`, in the staff audit log too) or the sweep's expiry (`via: "expiry"`); never the create's compensation or
   *  an orphan. Sent for the system org beside `QUICK_MATCH_CREATED`. Carries { quick_match_id, via, sport_key, kind }
   *  (`quick_match_id` the row's uuid, the name the created and saved events use, so the three join); never the match's name,
   *  an address, a user id or the home token. */
  QUICK_MATCH_DELETED: "quick_match_deleted",
  /** A quick match's free stream went live (owner 2026-12-28): one event a stream, sent for the system org. Carries { quick_match_id,
   *  sport_key, stream_number }; never the match's name, a person, a link or anything of the video. */
  QUICK_MATCH_STREAMED: "quick_match_streamed",
  /** Online Chess credits (spec 2026-11-23 §14): a division's package was PAID for the first time (the pay door, or the first open's
   *  "Pay and open"). Carries { size, cameras, credits, monthly, pass, pack, forfeited, plan, at_round_one }; `credits` is signed (a debit
   *  is positive, a return negative); never an id, a division's name or an address. Sent after the commit, never on a no-op. */
  ONLINE_CHESS_PACKAGE_BOUGHT: "online_chess_package_bought",
  /** Online Chess credits: a package that was already paid moved - a bigger size, cameras added, or a move down (a negative `credits`
   *  returns them). Same properties as `ONLINE_CHESS_PACKAGE_BOUGHT`. */
  ONLINE_CHESS_PACKAGE_RESIZED: "online_chess_package_resized",
  /** Online Chess credits: a paid, unfrozen package was refunded in full - a division delete or a competition
   *  delete. One event per package. Same properties as `ONLINE_CHESS_PACKAGE_BOUGHT`. */
  ONLINE_CHESS_PACKAGE_REFUNDED: "online_chess_package_refunded",
  /** The scoring pad (client, `v3/pad-events.ts`, as are the two below): it came on the screen, once per match per page load, whatever is
   *  re-rendered or turned on its side. Carries { sport_key, layout: "phone" | "standard", surface: "courtside" | "console" }, and for the
   *  phone layout { height: "under_748" | "748_809" | "810_up" }, the height the board gets in px. "courtside" is a device link,
   *  "console" the match page of a signed-in scorer. None of the three carries a name, a score, an id, a link or its token, and none is
   *  sent before the visitor accepts cookies: this one then goes at the Accept, what was done before it never.
   *  READ "courtside" AS A SMALL SAMPLE: /score/<token> shows no cookie banner (`isScorePad`, components/cookie-consent.tsx), so it comes
   *  only from a browser that accepted on another page of the site. A phone that has only ever scanned the code sends none of the three. */
  SCORING_PAD_OPENED: "scoring_pad_opened",
  /** The first entry this page load recorded in that match, once: when the pad has taken it, so not for a refused tap, a take-back, a
   *  match clock, or an entry still queued from before a reload. Carries { sport_key, layout, surface }. */
  SCORING_PAD_FIRST_ENTRY: "scoring_pad_first_entry",
  /** A control of the pad other than a score key was used. Carries { sport_key, layout, surface, action }: "undo" (an entry taken back with
   *  the pad's own controls), and from the phone layout only "players_opened", "more_opened", "details_opened" and "activity_opened" (the two
   *  buttons of its bar), "bowler_picked" (before the over's first ball) and
   *  "bowler_changed" (mid-over, when it is recorded). The two for the bowler carry { from: "more" | "players" } as well; the
   *  answer to the pad's own question at a new over is not sent. Never one event a ball. DO NOT COMPARE "undo" BETWEEN THE LAYOUTS:
   *  the page has Undo buttons of its own, not counted. Around the standard pad they are always there; on a phone only its activity
   *  has one, for the Start and for an entry made on another phone. */
  SCORING_PAD_ACTION: "scoring_pad_action",
} as const;

export type AnalyticsEvent = (typeof EVENTS)[keyof typeof EVENTS];

/** PostHog group type for our multi-tenant model — one group per club/org. */
export const ORG_GROUP = "organization";
