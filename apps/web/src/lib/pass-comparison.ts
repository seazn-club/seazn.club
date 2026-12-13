/**
 * The pass-vs-plan comparison the upgrade page renders (spec D10: "a
 * pass-vs-Pro comparison naming real limits").
 *
 * ── Why the numbers are not written down here ───────────────────────────────
 * The page this replaced hardcoded its claims in the dictionary, and one of
 * them was simply false: `upgrade.includes.entrants` promised "32 entrants per
 * division (Free: 16)" while the live matrix says the pass grants 64 and
 * Community already allows 32 — the offer undersold itself by half and libelled
 * the free plan, in four languages. Copy that quotes a limit rots the moment
 * `plan_entitlements` moves, and nothing fails when it does.
 *
 * So this module owns only the SHAPE of the table — which rows, in what order,
 * read from which entitlement keys — and every figure in it is read from
 * `plan_entitlements` at render time, by the same keys the resolver enforces.
 * The page cannot claim a limit the product does not grant.
 *
 * Pure: no DB, no React, no i18n. The page supplies the rows' values and turns
 * `CompareCell` into words in the viewer's language.
 */

import { FEE_BPS_KEY, formatFeePercent, isFeeBps } from "@/lib/fee-rate";
import type { MatrixData } from "@/lib/pricing-matrix";

/** `entrants` is a `number` row whose NULL is not "unlimited": the plan sets no cap and the format's own maximum applies. `everyPlan` is
 *  a row that holds on every plan with no entitlement behind it (the slideshow and the court screens): a tick whatever the table says. */
export type CompareKind = "number" | "entrants" | "fee" | "flag" | "everyPlan";

export interface CompareRow {
  /** `ui` dictionary key for the row label. */
  labelKey: string;
  /**
   * Entitlement keys this row reports. The FIRST drives the figures; the rest
   * exist so a ceiling arriving as `?feature=` can be matched to the row that
   * describes it (`formats.advanced` and `formats.double_elim` are one line to
   * a reader, two keys to the resolver).
   */
  features: string[];
  kind: CompareKind;
  /** `ui` dictionary key for a second line under the label: what a plan that has no tick still gets. */
  noteKey?: string;
}

/**
 * Ordered so the four rows a buyer can put a number on come first — those are
 * what a pass is bought for — and the yes/no rows follow. Not a sequence, so
 * the table carries no step numbering.
 */
export const PASS_COMPARE_ROWS: readonly CompareRow[] = [
  { labelKey: "upgrade.limit.divisions", features: ["divisions.per_competition.max"], kind: "number" },
  { labelKey: "upgrade.limit.entrants", features: ["entrants.per_division.max"], kind: "entrants" },
  // The AI-runs row (upgrade.limit.aiRuns) was retired here in v17 Phase 2
  // Task 5 (V322): scheduling.ai.runs_per_division.max no longer has a
  // plan_entitlements row (the credit wallet meters runs on every tier now),
  // so there is no longer a number for this table to quote.
  { labelKey: "upgrade.limit.fee", features: [FEE_BPS_KEY], kind: "fee" },
  {
    labelKey: "upgrade.limit.formats",
    features: ["formats.advanced", "formats.double_elim"],
    kind: "flag",
  },
  // The screens (plan limits C7): the slideshow and the court screens are on EVERY plan, so two rows with no entitlement behind them
  // (`screens-every-plan.test.ts` opens both as a Community organisation), then the one thing a plan changes: how instantly they
  // update, which is `realtime`. This slot held "Realtime scoreboard and slideshow", a dash for Free, which was false.
  { labelKey: "upgrade.limit.slideshow", features: [], kind: "everyPlan" },
  { labelKey: "upgrade.limit.courtScreens", features: [], kind: "everyPlan" },
  { labelKey: "upgrade.limit.realtime", features: ["realtime"], kind: "flag", noteKey: "upgrade.limit.realtime.note" },
  // The SAME `realtime` row, said again for the other thing it decides (owner, 2026-12-11): how fast live scores reach the public pages.
  // Read from the one cell, never from a list, so the two rows cannot disagree. A stream's overlay is not part of it: the signed key in
  // its URL gets realtime on every plan (server/overlay/overlay-access.ts), so it has no row here.
  { labelKey: "upgrade.limit.realtime.scores", features: ["realtime"], kind: "flag", noteKey: "upgrade.limit.realtime.scores.note" },
  { labelKey: "upgrade.limit.exports", features: ["exports.branded"], kind: "flag" },
  // Public player profiles LEFT this table at V393 and came BACK at V396.
  //
  // V393 retired the row on a premise that was true that day: community had
  // caught up on `dashboard.player_profiles`, so the row showed the same tick
  // on both sides — padding on a page whose whole job is to justify the pass's
  // price. V396 (owner ruling 2026-09-03) reversed exactly that move: the
  // three share loops became paid on Free again while both pass rungs kept
  // them, and `lib/pass-features.ts` re-entered this key into
  // `PASS_LIFTED_FEATURES` for that reason in the same wave. The removal
  // outlived its justification by a wave, and a comparison that omits a grant
  // the pass really lifts hides something the customer is paying for — the
  // same class of harm as the entrants claim this module was written to fix,
  // pointing the other way.
  //
  // The two lists must not disagree about whether the pass lifts this key:
  // `pass-comparison.test.ts`'s "still names the share loop V396 put back
  // behind the pass" reads community and event_pass out of the live matrix and
  // fails if either the row or the differential goes away.
  { labelKey: "upgrade.limit.profiles", features: ["dashboard.player_profiles"], kind: "flag" },
  {
    labelKey: "upgrade.limit.sponsors",
    features: ["sponsors.tiers", "sponsors.monetize"],
    kind: "flag",
  },
];

/** Every entitlement key the table needs, for one `in (…)` read. */
export const PASS_COMPARE_FEATURES: string[] = [
  ...new Set(PASS_COMPARE_ROWS.flatMap((r) => r.features)),
];

/** One `plan_entitlements` row, or `undefined` when the plan has no row at all. */
export type MatrixCell = { bool: boolean | null; int: number | null } | undefined;

export type CompareCell =
  /** A figure to print as-is ("10", "8%"). */
  | { type: "value"; text: string }
  /** No ceiling — a numeric row with a NULL cap (the divisions and teams rows). */
  | { type: "unlimited" }
  /** The entrants row's NULL: no plan cap, the format's own maximum applies (V577: Pro and the pass). Never "unlimited". */
  | { type: "formatMax" }
  /** The row was not loaded at all: a data fault, never a promise. Renders as a dash, apart from a stored NULL (F2-2: one meaning per state). */
  | { type: "missing" }
  | { type: "yes" }
  | { type: "no" };

/**
 * What one cell of the table says.
 *
 * The load-bearing case is a numeric key with NO CAP — a row whose `int_value`
 * is null. In the resolver that means "no ceiling was configured", which
 * `getLimit` reads as unlimited, and it is exactly how Pro grants unlimited
 * divisions (the row exists; the cap is null). Rendering it as a blank would
 * tell a buyer Pro offers nothing in the row where it offers most. A MISSING row
 * is the other state and is NOT the same words (F2-2): it is a dash.
 *
 * The same absence on a FLAG is the opposite claim: off, because a feature
 * nobody granted is not granted. The kinds are split for exactly this reason,
 * and `__tests__/pass-comparison.test.ts` pins today's matrix shape so a key
 * that quietly loses its row cannot slip through as "Unlimited".
 */
export function compareCell(kind: CompareKind, cell: MatrixCell, locale?: string): CompareCell {
  if (kind === "everyPlan") return { type: "yes" };
  if (kind === "flag") return cell?.bool === true ? { type: "yes" } : { type: "no" };
  if (cell === undefined) {
    // No row is not "no cap": it is unknown, and an unknown cell must never render as a promise (a fee: not included; any other
    // number: a dash). A STORED null below is the plan's own answer and reads as words.
    return kind === "fee" ? { type: "no" } : { type: "missing" };
  }
  if (cell.int === null) {
    if (kind === "fee") return { type: "no" };
    // An entrants cap with no value is the format's maximum, the same words the pricing matrix uses (`pricing.matrix.formatMax`).
    return kind === "entrants" ? { type: "formatMax" } : { type: "unlimited" };
  }
  // The card fee is stored in basis points (250 = 2.5%): printed as the percent a reader knows. A value that is not a rate is
  // unknown too, never printed.
  if (kind === "fee") {
    return isFeeBps(cell.int) ? { type: "value", text: formatFeePercent(cell.int, locale ?? "en") } : { type: "no" };
  }
  return { type: "value", text: String(cell.int) };
}

/** Does this row describe the feature key a ceiling arrived with? */
export function rowCovers(row: CompareRow, feature: string | null): boolean {
  return !!feature && row.features.includes(feature);
}

/**
 * Is the Event Pass bigger than Pro on BOTH sizes a pass is bought for: the divisions a competition can hold and the teams or players a
 * division can hold? The pricing page's line "built for one big event: more divisions and bigger draws than Pro" is true only while this
 * is, so the page shows it only when this answers yes and a catalogue edit that closes the gap removes the sentence instead of leaving
 * it false. A cell that is not a whole number (no row, or the NULL that means the format's own maximum) cannot be shown to be bigger, so
 * it answers no. Pure: the page passes the four cells it read from the plan table.
 */
export function passOutgrowsPro(figures: {
  passDivisions: number | null | undefined;
  proDivisions: number | null | undefined;
  passEntrants: number | null | undefined;
  proEntrants: number | null | undefined;
}): boolean {
  const bigger = (pass: number | null | undefined, pro: number | null | undefined): boolean =>
    Number.isInteger(pass) && Number.isInteger(pro) && (pass as number) > (pro as number);
  return bigger(figures.passDivisions, figures.proDivisions) && bigger(figures.passEntrants, figures.proEntrants);
}

/** The two limits `passOutgrowsPro` judges, and so the two a held pass carries past Pro: a refusal at either, for a competition whose
 *  pass is held, has no plan to send the organiser to. */
export const PASS_ABOVE_PRO_KEYS: ReadonlySet<string> = new Set(["divisions.per_competition.max", "entrants.per_division.max"]);

/** `passOutgrowsPro` over the plan table as the pages hold it (`loadPricingMatrix`): the four cells it judges, read for one pass rung. The
 *  one place the cells are picked, so the pricing page and the competition layout cannot read different ones. */
export function passOutgrowsProIn(matrix: MatrixData, passRung: string): boolean {
  const cell = (key: string, plan: string) => matrix[key]?.[plan]?.int_value;
  return passOutgrowsPro({
    passDivisions: cell("divisions.per_competition.max", passRung),
    proDivisions: cell("divisions.per_competition.max", "pro"),
    passEntrants: cell("entrants.per_division.max", passRung),
    proEntrants: cell("entrants.per_division.max", "pro"),
  });
}
