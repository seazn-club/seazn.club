// Domain grouping for entitlement keys — shared by /pricing and
// /admin/entitlements so the two surfaces tell the same story (V290).
// Keys NOT listed here are deliberately unadvertised (vestigial D9 keys) —
// /admin still shows them under "other". `domains.custom` used to be named
// here as "unadvertised until Spec 2 ships"; V393 deleted the key entirely, so
// there is no longer a row to advertise later.

/** Keys that stay in `plan_entitlements` and on the /pricing comparison (an all-true row still tells the "included on
 *  every plan" story, the `stats.player` precedent) but that NO code asks any more, so a staff edit of their cell
 *  or an override on them would silently do nothing. /admin drops them from their domain section; they must stay
 *  listed below (that is also what keeps them out of /admin's "other").
 *  `scoring.device_links`: V488 (owner, 2026-11-02, "make it free") — the gate calls are gone from
 *  `usecases/device-links.ts`, so the row only feeds the pricing tick. */
export const ADMIN_HIDDEN_FEATURES: ReadonlySet<string> = new Set(["scoring.device_links"]);

export const ENTITLEMENT_DOMAINS: { slug: string; features: string[] }[] = [
  // scorers.max is not listed here because the KEY no longer exists: V395
  // (entitlements v18 W2 T12, owner ruling 2026-09-03) deleted it from
  // plan_entitlements outright, and both enforcement branches now draw on
  // members.max. It used to be described here as "deliberately absent (#244) —
  // dormant legacy, surfaced under /admin's `other`"; there is nothing left for
  // /admin to surface. The scorer ROLE is untouched (#707).
  { slug: "scale", features: [
    "competitions.max_active", "orgs.max_owned", "divisions.per_competition.max",
    "entrants.per_division.max", "members.max",
    "clubs.max", "teams.max", "teams.squad_max",
    // stages.per_division.max is absent since V471 ("all stages are free",
    // owner ruling 2026-10-20): ∞ on every plan, so a comparison row would
    // read ∞/∞/∞/∞ — the officials.per_fixture.max precedent below. The key
    // itself is live (a staff override can still cap one organisation), so
    // /admin shows it under "other".
    "dashboard.public.max", "import.bulk",
  ]},
  { slug: "money", features: [
    "registration.enabled", "registration.paid", "sponsors.tiers", "sponsors.monetize",
  ]},
  { slug: "formats", features: [
    "formats.advanced", "formats.double_elim", "standings.custom_points",
    "standings.carry_over", "tiebreakers.custom", "discipline.enforced",
  ]},
  // scheduling.ai.runs_per_division.max retired (v17 Phase 2 Task 5, V322):
  // the AI credit wallet meters runs on every tier now, not a plan-graded
  // per-division count — the comparison table has nothing left to show here.
  { slug: "scheduling", features: [
    "scheduling.board", "scheduling.constraints", "scheduling.multi_division",
    "scheduling.ai",
    // The wallet `scheduling.ai` spends from (owner, 2026-11-16: "update the pricing page"). A count per month on a
    // subscription column; the Event Pass column shows its one-time top-up instead (pricing-matrix.ts `aiCreditsRow`).
    "ai.credits.monthly",
    "schedule.checkpoints.max", "schedule.versioning",
  ]},
  // W1 (entitlements v18, owner ruling 2026-08-30): `scoring.ball_by_ball`,
  // `scoring.rally_by_rally` and `scoring.match_timeline` are NOT listed —
  // V390 deleted their `plan_entitlements` rows, so a comparison row here
  // would render an empty column on every plan while telling a reader that
  // recording detail is something plans differ on. It is not: every band is
  // free on every plan.
  { slug: "scoring", features: [
    // W3-A (2026-09-06): `stats.player` (the per-division record) is now free
    // on every plan — kept in this list rather than removed, same precedent
    // as `formats.double_elim` above (an all-true row still tells the "this
    // is included" story). `stats.player.career` is the NEW key for the
    // leverage half split off it — the cross-division career rollup,
    // Pro + pass — placed immediately after so the pair reads as one split
    // rather than two unrelated rows.
    // `scoring.audit_export` joined on 2026-12-14 (owner: "add both"): the signed match audit trail download, which Community lacks and the pass
    // and Pro have. It sat in no section (so /admin showed it under "other" and /pricing not at all); it is one row in both now.
    "scoring.device_links", "scoring.audit_export", "cricket.dls", "stats.player", "stats.player.career",
    // The public player card that carries those stats. Grouped with the player
    // data rather than with `brand` so a reader comparing plans finds both
    // player rows together; the `dashboard.` prefix is not a domain signal
    // (dashboard.public.max sits under scale, dashboard.branding under brand).
    "dashboard.player_profiles",
  ]},
  // Streaming joined the comparison on 2026-11-16 (owner: "need to update the pricing page"). Until then the three keys
  // were deliberately in NO section (Task 14b left /pricing as an owner question). Both flags are true on every plan —
  // the all-true precedent of `formats.double_elim` — and the credits row is the one that differs.
  //
  // Plan limits D7 (owner, 2026-12-13): two more rows read straight from V577's catalogue keys, after the credits row they qualify.
  // `streaming.own_channel_free` (a stream to the organiser's own channel costs no credit: the Event Pass only) and
  // `streaming.courts_at_once.max` (how many courts one organisation streams at once). /admin lists them under this section too,
  // where they were under "other" until now.
  { slug: "streaming", features: [
    "streaming.relay", "streaming.overlay", "streaming.credits.monthly",
    "streaming.own_channel_free", "streaming.courts_at_once.max",
  ]},
  // The hall TV screens (plan limits C7, owner 2026-12-08): the slideshow and the court screens are on EVERY plan, so /pricing's two
  // rows for them have no entitlement behind them (`EVERY_PLAN_ROWS` in lib/pricing-matrix.ts); what a plan changes is how fast the
  // screens update, and that is `realtime`, which sat under `brand` as "Realtime scoreboard & slideshow" until the slideshow was
  // found to run on Community. Listed here so /admin keeps showing the one switch under the section it now belongs to.
  { slug: "screens", features: ["realtime"] },
  // officials.per_fixture.max is absent: V319 makes it ∞ on every plan, so a
  // comparison row would read ∞/∞/∞/∞ and tell no story. The roles_multi/marks
  // ticks already say "officials are included on every plan"; officials.auto is
  // the only real differentiator left.
  { slug: "officials", features: [
    "officials.roles_multi", "officials.auto", "officials.marks",
  ]},
  // `dashboard.branding` left this list in W2 (entitlements v18 T17) and
  // `dashboard.theme` took its place. Not a rename — a correction of which key
  // the row was ever describing. The label has always read "Your colours on
  // public pages" — and the colour is exactly what V397 split out, while
  // `dashboard.branding` is badge removal alone. The four locale strings are
  // re-pointed rather than duplicated: nothing else read the old key.
  //
  // The badge row does not simply move across, for the same reason
  // `support.priority` left below: V396 made badge removal staff-granted, and
  // no `/pricing` column holds it (design §4 — it is a Contact-us
  // conversation), so the row would render a tick-free line in all
  // four columns. Worse than telling no story: it would have told a Pro
  // subscriber their colours are not included, which is what it did between
  // V396 and V397. Badge removal is a Contact-us conversation now.
  //
  // /admin keeps showing `dashboard.branding` — `entitlement-admin.ts` files
  // every key this list omits under its trailing "other" section.
  { slug: "brand", features: [
    "branding", "dashboard.theme", "embeds.enabled",
    "discovery.listed", "discovery.featured", "discovery.branding",
    "exports", "exports.branded", "news.auto",
  ]},
  // support.priority left this list in W2 (entitlements v18): V393 deleted the
  // key from `plan_entitlements`, and a comparison row for a key with no rows
  // renders "—" in every column — a paywall tick for something no plan grants.
  // Priority support is now a Contact-us conversation (design §4), not a matrix
  // row. The `pricing.matrix.support.priority` label stays in the four
  // dictionaries as an unused key: `lib/i18n-keys.ts` is generated from the en
  // dictionaries and NOT from this list, so nothing here orphans it, and the
  // dictionary tree is W3's to prune.
  { slug: "platform", features: [
    "clubs.hierarchy", "logos.bulk", "api.access", "api.write",
  ]},
];
