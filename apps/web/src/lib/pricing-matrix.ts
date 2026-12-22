// Pricing comparison rows rendered FROM plan_entitlements (spec 2026-07-18
// pro-plus-tier §5) — the marketing table can't drift from what the resolver
// actually enforces. Pure: the page queries the four plan columns and pivots
// them through here, grouped by ENTITLEMENT_DOMAINS so /pricing and
// /admin/entitlements tell the same story.
import { ENTITLEMENT_DOMAINS } from "@/lib/entitlement-domains";
import { featurePlan } from "@/lib/feature-copy";
import { FEE_BPS_KEY, formatFeePercent, isFeeBps } from "@/lib/fee-rate";
import { ALL_PLAN_KEYS, formatMinor, PASS_KEYS, type Currency } from "@/lib/currency";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import { creditWorthMinor } from "@/lib/stream-credit-worth";
import { streamCost } from "@/server/relay/domain/stream-cost";

export interface MatrixCell {
  bool_value: boolean | null;
  int_value: number | null;
}

/** feature_key → plan_key → cell, straight from plan_entitlements. */
export type MatrixData = Record<string, Record<string, MatrixCell>>;

/**
 * Every column of the comparison table, in render order — and the exact plan
 * list `/pricing` reads from `plan_entitlements`.
 *
 * ONE list, because the table used to have three: a hardcoded `where plan_key
 * in (…)` in the page's query, a fixed set of named fields on `PricingRow`,
 * and a hand-written `<th>` row. Adding the L rung (v17 #294) meant a plan
 * could be in the query and still have nowhere to render — and a plan with
 * nowhere to render inherits the neighbouring column's numbers, which on this
 * page means quoting M's 128-entrant ceiling to someone paying to remove it.
 * Deriving the query, the row shape and the headings from this tuple makes
 * that class of gap a type error instead.
 *
 * Entitlements v18: derived from `lib/currency.ts`'s `ALL_PLAN_KEYS` — every
 * plan in the database, each of which is an offer a reader can take (the retired
 * larger pass rung and the Enterprise plan have no row any more). This table
 * exists to help a reader CHOOSE between the offers, and a column for an offer
 * with no checkout behind it is a choice that cannot be taken.
 * `lib/entitlement-admin.ts`'s `ADMIN_PLAN_KEYS` derives from the same list, so a
 * plan added to one can't be forgotten on the other.
 */
export const PRICING_PLAN_KEYS = ALL_PLAN_KEYS;

export type PricingPlanKey = (typeof PRICING_PLAN_KEYS)[number];

/** Column heading, per plan. A `Record` so a plan added above without a
 *  heading is a compile error rather than a blank column. */
export const PRICING_COLUMN_LABEL_KEY: Record<PricingPlanKey, string> = {
  community: "pricing.table.community",
  event_pass: "pricing.table.pass",
  pro: "pricing.table.pro",
};

/** The rungs of the Event Pass ladder — the columns that fall through to
 *  community, because a pass grants only what it explicitly lifts. */
const PASS_PLANS: ReadonlySet<string> = new Set<string>(PASS_KEYS);

export interface PricingRow {
  labelKey: string;
  /** Optional second line under the label, always a dict KEY. Used where a
   *  bare number would mislead — the orgs row is a price, not an allowance
   *  (billing-groups spec 2026-07-21 §Surfaces to update). */
  noteKey?: string;
  /** One rendered value per column, keyed by plan. */
  cells: Record<PricingPlanKey, string>;
  /** A second, smaller line under a column's value ("worth $7.50", "up to 8 courts at once"), for the plans that have one. Finished words:
   *  the builder says them in the viewer's language and currency. Absent for a row that has none; a plan not listed has none. */
  details?: Partial<Record<PricingPlanKey, string>>;
  /** The cells are sentences, not figures: the table lets them wrap and the phone accordion stacks the value under its label instead of
   *  setting the two side by side (a 65-character value beside a label is a column 80px wide). */
  wide?: true;
}

/**
 * What a row needs to say its words: the viewer's language, that language's marketing dictionary and the currency the page prices in.
 * The cells of the plain rows are locale-free literals (a number, ∞, a tick), but a row that says "1 Seazn credit per match" or
 * "worth $7.50" owes the reader a sentence, and a sentence needs all three. Required: a builder asked without them would have to
 * guess a language, and a guess prints the wrong one.
 */
export interface PricingCellContext {
  locale: Locale;
  dict: Dict;
  currency: Currency;
}

/** Build a row's cells by asking `value` for each column in turn. */
function cellsFor(value: (plan: PricingPlanKey) => string): Record<PricingPlanKey, string> {
  return Object.fromEntries(PRICING_PLAN_KEYS.map((p) => [p, value(p)])) as Record<
    PricingPlanKey,
    string
  >;
}

export interface PricingSection {
  labelKey: string;
  rows: PricingRow[];
}

const CHECK = "✓";
const DASH = "—";
// Locale-free: rendered as-is, never translated to the English word
// "Unlimited" (approved UI-copy decision 2026-07-18).
const INF = "∞";

function intCell(cell: MatrixCell | undefined): string {
  if (!cell) return DASH;
  return cell.int_value === null ? INF : String(cell.int_value);
}

function boolCell(cell: MatrixCell | undefined): string {
  return cell?.bool_value === true ? CHECK : DASH;
}

/** The dictionary key a NULL entrants cell prints as: "Format maximum". The page translates a `pricing.matrix.`-prefixed cell. */
const FORMAT_MAX_CELL = "pricing.matrix.formatMax";
const ENTRANTS_FEATURE = "entrants.per_division.max";

/**
 * Entrants per division. A NULL here is NOT "unlimited": the plan sets no ceiling, so each format's own maximum applies
 * (design 2026-11-21 §3.2: a league, a bracket and a ladder each stop somewhere), and ∞ would promise a division the product
 * cannot start. It prints as words, which is the one place a NULL int cell is not ∞. A finite figure prints as a number, so a
 * staff-set cap on a plan moves the page; a MISSING cell is still a dash.
 */
function entrantsCell(cell: MatrixCell | undefined): string {
  if (!cell) return DASH;
  return cell.int_value === null ? FORMAT_MAX_CELL : String(cell.int_value);
}

/**
 * The raw cell a column should render, with the resolver's own fall-through.
 *
 * A feature key missing from a PASS rung's matrix falls through to the
 * community plan at resolution time — mirror that here so the table tells the
 * truth about what a passed competition actually gets. It applies to BOTH
 * rungs: V341 derives L from M, so the keys L has no row for are exactly the
 * keys M has no row for, and rendering "—" there would make the more expensive
 * rung look like it grants less.
 */
function cellAt(data: MatrixData, feature: string, plan: PricingPlanKey): MatrixCell | undefined {
  const direct = data[feature]?.[plan];
  if (direct) return direct;
  return PASS_PLANS.has(plan) ? data[feature]?.community : undefined;
}

// Quota-style features render a count (∞ for unlimited); every other feature
// in the domains below is a plain on/off flag.
const INT_FEATURES = new Set([
  "orgs.max_owned",
  "divisions.per_competition.max",
  "entrants.per_division.max",
  "members.max",
  // scorers.max is not here because the KEY is gone: retired from the
  // comparison by #244 while it was dormant, then deleted from
  // plan_entitlements outright by V395 (entitlements v18 W2 T12) once the seat
  // stopped being sold separately. officials.per_fixture.max dropped because
  // V319 made it ∞ on every plan — an all-∞ row tells no story — and V393 then
  // deleted that key too.
  "clubs.max",
  "teams.max",
  "teams.squad_max",
  // stages.per_division.max dropped at V471 ("all stages are free", owner
  // ruling 2026-10-20): ∞ on every plan, the same all-∞ row that retired
  // officials.per_fixture.max above. Its key stays in plan_entitlements (an
  // override can still cap one organisation), so /admin lists it under
  // "other".
  "dashboard.public.max",
  "import.bulk",
  "schedule.checkpoints.max",
  // How many courts one organisation may stream at once (V577: Community 1, Pro 4, the pass 8). NULL is "no limit" and prints ∞.
  "streaming.courts_at_once.max",
  // scheduling.ai.runs_per_division.max retired (v17 Phase 2 Task 5, V322):
  // the graded per-division run cap is gone, replaced by the AI credit
  // wallet, which meters spend rather than a plan-graded count — there is no
  // longer a number to render here.
]);

function cellFormatter(feature: string): (cell: MatrixCell | undefined) => string {
  if (feature === ENTRANTS_FEATURE) return entrantsCell;
  return INT_FEATURES.has(feature) ? intCell : boolCell;
}

/** Entry fees fold two keys into one honest cell: enabled + platform cut. */
function feeCell(data: MatrixData, plan: PricingPlanKey, locale?: string): string {
  if (cellAt(data, "registration.paid", plan)?.bool_value !== true) return DASH;
  const cut = cellAt(data, FEE_BPS_KEY, plan)?.int_value;
  // The percent the way the viewer's locale writes it: "2.5%" in English, "2,5 %" in French (the cards' own template says the same).
  return isFeeBps(cut) ? `${CHECK} ${formatFeePercent(cut, locale ?? "en")}` : CHECK;
}

/**
 * The two org-wide counts a pass takes its competition OUT of (`liveUnpassedCompetition`, usecases/entitlement-freeze:
 * a passed competition holds neither an active slot nor a public-dashboard slot). A pass has no row for either, so a
 * bare number in its column would be Community's, and would read as "the pass buys nothing here".
 */
const PASSED_EVENT_FEATURES = ["competitions.max_active", "dashboard.public.max"] as const;
type PassedEventFeature = (typeof PASSED_EVENT_FEATURES)[number];
const isPassedEventFeature = (feature: string): feature is PassedEventFeature =>
  (PASSED_EVENT_FEATURES as readonly string[]).includes(feature);

/**
 * Quota semantics differ per offer: free counts active comps, a pass IS one
 * competition, Pro/Pro Plus have no cap — prose beats a bare number here.
 * The `pass` cell holds a `pricing.matrix.`-prefixed dict KEY (translated
 * prose) — every other cell in this module is a locale-free literal (a
 * number, ∞, ✓ or —). The page distinguishes the two by that prefix before
 * calling `t()`.
 */
function competitionsRow(data: MatrixData, feature: PassedEventFeature): PricingRow {
  const cell = data[feature];
  return {
    labelKey: `pricing.matrix.${feature}`,
    // Both rungs read the prose cell: a pass IS one competition, at either
    // size. What L buys is a bigger event, never more of them.
    cells: cellsFor((plan) =>
      PASS_PLANS.has(plan) ? "pricing.matrix.passedEvent" : intCell(cell?.[plan]),
    ),
  };
}

/**
 * Says who bears Stripe's own processing cost: the registration checkout is a
 * destination charge (transfer_data + application_fee_amount, no
 * on_behalf_of; registrations/checkout.ts) on accounts whose fees_collector is
 * "application", so Stripe's fee comes out of our percentage, not the club's
 * share (P2, 2026-12-22; this note first said the opposite). Added in W3 fix
 * round 2, item 6 — the same disclosure the `pricing.faq.platformFee` FAQ
 * entry states in full; this is the row a buyer actually forms the number
 * from, so it carries the qualifier too, not just the FAQ three sections down.
 */
function feesRow(data: MatrixData, locale?: string): PricingRow {
  return {
    labelKey: "pricing.matrix.fees",
    noteKey: "pricing.matrix.fees.note",
    cells: cellsFor((plan) => feeCell(data, plan, locale)),
  };
}

/**
 * Since billing groups (spec 2026-07-21) one subscription covers several
 * organisations, so this row is a PRICE, not an allowance: the count is what
 * the plan's bill may stretch to, and each organisation past the first costs
 * half the plan's rate. The number still comes from `orgs.max_owned` in
 * plan_entitlements — only the framing is added, as a translated note key, so
 * nothing about the ladder is hardcoded here.
 */
function orgsRow(data: MatrixData): PricingRow {
  return {
    labelKey: "pricing.matrix.orgs.max_owned",
    noteKey: "pricing.matrix.orgs.max_owned.note",
    cells: cellsFor((plan) => intCell(cellAt(data, "orgs.max_owned", plan))),
  };
}

/** A one-time amount an Event Pass adds, as against the monthly count beside it: "+3", never a bare "3". */
function oneOffCell(amount: number | null | undefined): string {
  return amount == null || amount <= 0 ? DASH : `+${amount}`;
}

/**
 * Free match streams. A subscription column is a MONTHLY grant; a pass column is the ONE-OFF amount granted when the
 * pass is bought (usecases/stream-credits.ts `streamMonthlyRate`: a pass key never grants monthly). So a pass reads
 * its OWN row and never falls through to community — a pass with no row adds nothing, which is what "—" says.
 *
 * Each count that is a number carries what those credits are WORTH, as the second line of its cell ("worth $7.50": the count at the
 * cheapest per-credit price among the packs on sale, `lib/stream-credit-worth.ts`). A dash, an ∞ and a 0 price nothing; a currency the
 * packs have no price for prices nothing either, so the line is then absent rather than "worth $0".
 */
function streamCreditsRow(data: MatrixData, ctx: PricingCellContext): PricingRow {
  const cell = data["streaming.credits.monthly"];
  const details: Partial<Record<PricingPlanKey, string>> = {};
  for (const plan of PRICING_PLAN_KEYS) {
    const count = cell?.[plan]?.int_value;
    if (count == null) continue;
    const worth = creditWorthMinor(count, ctx.currency);
    if (worth !== null) details[plan] = t(ctx.dict, "pricing.streams.worth", { price: formatMinor(worth, ctx.currency) });
  }
  return {
    labelKey: "pricing.matrix.streaming.credits.monthly",
    noteKey: "pricing.matrix.streaming.credits.monthly.note",
    cells: cellsFor((plan) => (PASS_PLANS.has(plan) ? oneOffCell(cell?.[plan]?.int_value) : intCell(cell?.[plan]))),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

/**
 * Streaming to your own channel (plan limits D7, reworded by Task 7b at the owner's word, 2026-12-14). It used to be a tick under the
 * Event Pass ("Free on an Event Pass") whose label said nothing about WHAT was free until a reader opened the bubble. Now each plan's
 * column says what a stream to the organiser's own channel costs there:
 *   - a plan that holds `streaming.own_channel_free` (the Event Pass): "Unlimited streams to your own channel (YouTube)",
 *     with "up to {n} courts at once" under it, `n` read from that plan's `streaming.courts_at_once.max`;
 *   - every other plan: "{n} Seazn credit per match".
 * The branch and the `n` are the ENGINE's: `streamCost` (relay/domain/stream-cost.ts) is the one place the cost of a stream is decided and
 * the one the go-live charges, so the page cannot say "1" while the start charges 2, and a pass that is made to cost a credit stops saying
 * "Unlimited". "Unlimited" is the claim that there is no count of streams to run out of (admission has no such count; the ceilings are
 * the courts streaming at once and the phone), which `pricing-matrix-stream-rows.test.ts` drives through `admit` before it checks the copy.
 *
 * A cell it cannot read (no row, a NULL flag) is a dash and carries no line: neither "Unlimited" nor a price is said about a plan the table
 * does not describe. A pass with no row of its own takes Community's, like every pass cell (`cellAt`).
 */
function ownChannelRow(data: MatrixData, ctx: PricingCellContext): PricingRow {
  const details: Partial<Record<PricingPlanKey, string>> = {};
  const cells = cellsFor((plan) => {
    const flag = cellAt(data, "streaming.own_channel_free", plan)?.bool_value;
    if (flag === undefined || flag === null) return DASH;
    const { credits } = streamCost("own_channel", { ownChannelFree: flag });
    if (credits > 0) return plural(ctx.dict, "pricing.matrix.streaming.own_channel_free.perMatch", credits, ctx.locale);
    const courts = cellAt(data, "streaming.courts_at_once.max", plan)?.int_value;
    if (courts != null && courts > 0) {
      details[plan] = plural(ctx.dict, "pricing.matrix.streaming.courts_at_once.upTo", courts, ctx.locale);
    }
    return t(ctx.dict, "pricing.matrix.streaming.own_channel_free.unlimited");
  });
  return {
    labelKey: "pricing.matrix.streaming.own_channel_free",
    noteKey: "pricing.matrix.streaming.own_channel_free.note",
    cells,
    wide: true,
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

/**
 * AI credits. Monthly on a subscription column, from `ai.credits.monthly`. A pass column reads its OWN row of the same key and shows
 * it as the one-off amount `grantPassAiCredits` pays once, at purchase (lib/pass-ai-credits.ts reads that same row), so the card
 * and the grant cannot name two figures. A pass with no readable row adds nothing, which is what "—" says.
 */
function aiCreditsRow(data: MatrixData): PricingRow {
  const cell = data["ai.credits.monthly"];
  return {
    labelKey: "pricing.matrix.ai.credits.monthly",
    noteKey: "pricing.matrix.ai.credits.monthly.note",
    cells: cellsFor((plan) => (PASS_PLANS.has(plan) ? oneOffCell(cell?.[plan]?.int_value) : intCell(cell?.[plan]))),
  };
}

/** The merged row of the Standings and rules section: one line, two entitlements. Not a feature key (the domain list names the two real keys,
 *  which /admin shows one by one): the name /pricing's split (`PRICING_SECTION_PARTS`) gives to the pair. */
export const OWN_RULES_ROW = "standings.own_rules";
/** The two entitlements "Your own points and tiebreakers" reads. */
export const OWN_RULES_FEATURES = ["standings.custom_points", "tiebreakers.custom"] as const;

/**
 * "Your own points and tiebreakers" (owner, 2026-12-14): a division can set its own points for a win, a draw and a loss AND its own tiebreakers, and the
 * two are one idea to a reader comparing plans, so one row says both. It ticks only where BOTH hold: a plan with one of the two would otherwise read as
 * having both. Each plan's flags are read like every other row's, a pass column falling through to community.
 */
function ownRulesRow(data: MatrixData): PricingRow {
  return {
    labelKey: `pricing.matrix.${OWN_RULES_ROW}`,
    cells: cellsFor((plan) =>
      OWN_RULES_FEATURES.every((feature) => cellAt(data, feature, plan)?.bool_value === true) ? CHECK : DASH,
    ),
  };
}

/** The dictionary key a staff-granted row's cell prints as: "Contact us". The page translates a `pricing.matrix.`-prefixed cell. */
export const CONTACT_US_CELL = "pricing.matrix.contactUs";

/**
 * A staff-granted row: a feature no self-serve plan sells, that our team switches on for one organisation (design §5; `featurePlan` in
 * lib/feature-copy.ts is the one list, and the upgrade gate and the plan badge read it too). Today that is `api.write`; the badge removal
 * is on the list but has no row in this table. Its row prints "Contact us" under every column rather than a bare dash, which would read as
 * a flat "no" with nowhere to go, or a tick, which would promise a plan sells it.
 *
 * Only a boolean row can be one (`buildRow` gates it on `fmt === boolCell`): an int row is a cap, never a yes/no a team switches on.
 */
function isStaffGrantedFeature(feature: string): boolean {
  return featurePlan(feature) === "staff";
}

/**
 * The note a row carries for its own sake, by the feature it reads: what the page shows in the bubble behind the label. A table, not a
 * chain of `feature === …` tests, because the rows that explain themselves are a list that grows (plan limits D7 added two).
 *  - `realtime`: what a plan without it still gets (the screens update, a little later): a dash under "Screens update instantly" would
 *    otherwise read as "the screens do not update".
 *  - `sponsors.monetize`: the one money claim this row owes: what a sponsorship paid by card costs (SPONSOR_PLATFORM_FEE_PERCENT, a fixed
 *    rate that is NOT the entry-fee rate in the row above it).
 *  - `streaming.courts_at_once.max`: what counts as a court at once (a stream sent from OBS does not).
 * The credit rows, the own-channel row, the fees row and the orgs row carry theirs from their own builders above.
 */
const ROW_NOTE: ReadonlyMap<string, string> = new Map([
  ["realtime", "pricing.matrix.realtime.note"],
  ["sponsors.monetize", "pricing.matrix.sponsors.monetize.note"],
  ["streaming.courts_at_once.max", "pricing.matrix.streaming.courts_at_once.max.note"],
]);

function buildRow(data: MatrixData, feature: string, ctx: PricingCellContext): PricingRow {
  if (isPassedEventFeature(feature)) return competitionsRow(data, feature);
  if (feature === "orgs.max_owned") return orgsRow(data);
  // registration.paid is never rendered bare — it's folded with
  // registration.fee_bps into the honest "fees" row instead.
  if (feature === "registration.paid") return feesRow(data, ctx.locale);
  if (feature === "streaming.credits.monthly") return streamCreditsRow(data, ctx);
  if (feature === "streaming.own_channel_free") return ownChannelRow(data, ctx);
  if (feature === "ai.credits.monthly") return aiCreditsRow(data);
  if (feature === OWN_RULES_ROW) return ownRulesRow(data);
  const fmt = cellFormatter(feature);
  // A staff-granted row (design §5) says "Contact us" and routes with a note, through the same noteKey mechanism `orgsRow` and `feesRow`
  // already use, never a second rendering path.
  if (fmt === boolCell && isStaffGrantedFeature(feature)) {
    return {
      labelKey: `pricing.matrix.${feature}`,
      noteKey: "pricing.matrix.staffGranted.note",
      cells: cellsFor(() => CONTACT_US_CELL),
    };
  }
  const noteKey = ROW_NOTE.get(feature);
  return {
    labelKey: `pricing.matrix.${feature}`,
    ...(noteKey ? { noteKey } : {}),
    cells: cellsFor((plan) => fmt(cellAt(data, feature, plan))),
  };
}

/**
 * Rows that hold on EVERY plan and have no entitlement behind them, by the section they lead (plan limits C7). The slideshow and the
 * court screens open for any organisation: nothing asks `hasFeature` for them (the pages and `server/tv/court-view.ts` ask only for
 * `realtime`, which decides how fast the screens update, not whether they open), so there is no `plan_entitlements` row for a
 * comparison to read. A tick here is a claim about the product, held by `screens-every-plan.test.ts`, which opens both as a Community
 * organisation; it is not a cell of the table, so an unloaded table does not change it.
 */
const EVERY_PLAN_ROWS: Readonly<Record<string, readonly { labelKey: string; noteKey?: string }[]>> = {
  screens: [{ labelKey: "pricing.matrix.screens.slideshow" }, { labelKey: "pricing.matrix.screens.court" }],
  // "League, groups, knockout and Swiss" (owner, 2026-12-14): the formats no plan gates. Which formats those are is a claim about the two
  // format gates (`stageNeedsDoubleElimGate`, `stageNeedsAdvancedFormatsGate`), held by `pricing-matrix-format-rows.test.ts`, which derives the free
  // templates from them and checks the note below names every one by the picker's own name and no gated one.
  formats: [{ labelKey: "pricing.matrix.formats.core", noteKey: "pricing.matrix.formats.core.note" }],
};

function everyPlanRow({ labelKey, noteKey }: { labelKey: string; noteKey?: string }): PricingRow {
  return { labelKey, ...(noteKey ? { noteKey } : {}), cells: cellsFor(() => CHECK) };
}

/**
 * Whole sections that hold on EVERY plan and belong to no entitlement domain, printed straight after the domain section they follow (Task 22b, owner,
 * 2026-12-15). `ENTITLEMENT_DOMAINS` is left alone: /admin groups by it, and a section with no entitlement behind it has nothing to switch there.
 *
 * "QR codes": the six QRs the product prints or shows, each ticked under every plan. Each note was read against the code on 2026-12-16, and each
 * says only what the code does:
 *  - Remote scoring: a device link scores ONE match with no account and no app (`scoring.device_links`, true on all three plans).
 *  - Printed scorer sheets: one device-link QR per match (`scorer-sheet-pdf.ts`); the window picks a Day, and may narrow it to a Division or a Court.
 *  - Match Day: a code is minted for one day over the whole competition, one venue or some courts, and the Seazn Sports Mobile App scans it; no plan gate.
 *  - Streaming: a phone (Android, as the streaming row above says) is paired to one match or one court (`streaming.relay`, true on all three plans). A
 *    phone start streams with the phone drawing the overlay (`STAGE_A_START_MODE`), so `streamCost` is one credit unless it is the own-channel path of
 *    an Event Pass; the own-channel row above says "(YouTube)" and this note follows it.
 *  - TV screen: a COURT board has a switch for a scoring QR and it starts OFF (a wall never has one), so the note says it is switched on, not that it is on.
 *  - Poster: `/live/{org}/{competition}/poster` prints a QR to the competition's public hub page; no plan gate.
 */
const EVERY_PLAN_SECTIONS: Readonly<Record<string, readonly { slug: string; rows: readonly { labelKey: string; noteKey: string }[] }[]>> = {
  screens: [
    {
      slug: "qr",
      rows: ["remote", "sheets", "matchDay", "stream", "tv", "poster"].map((name) => ({
        labelKey: `pricing.matrix.qr.${name}`,
        noteKey: `pricing.matrix.qr.${name}.note`,
      })),
    },
  ],
};

/**
 * Rows that say a second thing one entitlement decides, listed straight after the row that owns it (owner, 2026-12-11): `realtime` is how
 * instantly the screens update AND how instantly live scores reach the public pages. The second row is read from the SAME cells, never from
 * a list of its own, so the two cannot disagree. A stream's overlay is not named: the signed key in its URL gets realtime on every plan
 * (server/overlay/overlay-access.ts), so what a plan changes there is nothing.
 */
const ALSO_SAID_BY: Readonly<Record<string, readonly { labelKey: string; noteKey: string }[]>> = {
  realtime: [{ labelKey: "pricing.matrix.realtime.scores", noteKey: "pricing.matrix.realtime.scores.note" }],
};

function rowsOf(data: MatrixData, feature: string, ctx: PricingCellContext): PricingRow[] {
  const row = buildRow(data, feature, ctx);
  return [row, ...(ALSO_SAID_BY[feature] ?? []).map((also) => ({ ...row, ...also, cells: { ...row.cells } }))];
}

/**
 * A domain /admin shows as ONE section that /pricing prints as several (owner, 2026-12-14): the old Formats section held six rows nobody could
 * tell apart, and reads better as the competition formats on one side and the standings and rules on the other. The split is done HERE, in the
 * pricing layer, and `ENTITLEMENT_DOMAINS` is left alone: /admin groups by it and still lists all six keys under Formats, one switch each.
 * A part names the features it prints, in order, or the merged row (`OWN_RULES_ROW`, which reads two keys); a domain not listed here is one section
 * under its own slug. `pricing-matrix-format-rows.test.ts` holds that the parts together read every key of the domain exactly once.
 */
export const PRICING_SECTION_PARTS: Readonly<Record<string, readonly { slug: string; features: readonly string[] }[]>> = {
  formats: [
    { slug: "formats", features: ["formats.double_elim", "formats.advanced"] },
    { slug: "standings", features: [OWN_RULES_ROW, "standings.carry_over", "discipline.enforced"] },
  ],
};

/** The sections /pricing prints, in domain order (a split domain's parts in the order of `PRICING_SECTION_PARTS`). Keys not listed in
 *  ENTITLEMENT_DOMAINS (vestigial D9 keys + domains.custom) are never rendered. */
export function buildPricingSections(data: MatrixData, ctx: PricingCellContext): PricingSection[] {
  return ENTITLEMENT_DOMAINS.flatMap((domain) => [
    ...(PRICING_SECTION_PARTS[domain.slug] ?? [{ slug: domain.slug, features: domain.features }]).map((part) => ({
      labelKey: `pricing.matrix.section.${part.slug}`,
      rows: [
        ...(EVERY_PLAN_ROWS[part.slug] ?? []).map(everyPlanRow),
        ...part.features.flatMap((feature) => rowsOf(data, feature, ctx)),
      ],
    })),
    ...(EVERY_PLAN_SECTIONS[domain.slug] ?? []).map((section) => ({
      labelKey: `pricing.matrix.section.${section.slug}`,
      rows: section.rows.map(everyPlanRow),
    })),
  ]);
}

/**
 * The sections a table with only `columns` should print. A row whose ONLY ticks sit in a column that is not shown would print dashes
 * under every column that is: a row ticked under the Event Pass alone, with the pass off sale, reads as "not included". So that row leaves with its column,
 * and a section left with no rows leaves with them. A row with no tick anywhere (a figure, a note) is never hidden by this: it has
 * something to say to whoever is left. A tick is a cell that starts with the check mark, so "✓ 5%" counts as one.
 */
export function sectionsForColumns(sections: readonly PricingSection[], columns: readonly PricingPlanKey[]): PricingSection[] {
  const shown = new Set<PricingPlanKey>(columns);
  const ticked = (cell: string) => cell.startsWith(CHECK);
  return sections
    .map((section) => ({
      ...section,
      rows: section.rows.filter((row) => {
        const tickedIn = PRICING_PLAN_KEYS.filter((plan) => ticked(row.cells[plan]));
        return tickedIn.length === 0 || tickedIn.some((plan) => shown.has(plan));
      }),
    }))
    .filter((section) => section.rows.length > 0);
}
