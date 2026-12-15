// What an Event Pass adds to a viewer's plan, as the lines Plan & Billing (and the pricing page's paid column) print (billing redesign PR 6
// Task 11; owner ruling B, 2026-12-14).
//
// A Pro viewer is not told the pass's whole feature list: they already hold most of it. They are told the axes where the pass BEATS their
// plan, and those are read from `plan_entitlements` (the matrix `loadPricingMatrix` returns), never typed. When a catalogue edit lifts Pro's
// courts to the pass's, the courts phrase leaves the sentence by itself; when the pass beats Pro nowhere, there are no axes and no pitch.
//
// The comparators are the checkout gate's own (`passBeatsPlan`, lib/pass-vs-plan.ts): `intIsBetter` for a cap or a fee (a LOWER card fee is
// the better one), and "pass true, plan not true" for a flag. Like it, only a cell present on BOTH sides is evidence: the plan table is
// sparse, and a missing row falls through to false/0 in the resolver rather than meaning "unlimited". AI credits are never an axis: the
// pass's figure is given once and the plan's every month, so there is nothing to compare (`passBeatsPlan` skips them too).
//
// Pure: no database. The server pages hand it the matrix they already loaded.
import { FEE_BPS_KEY, feeNumber, isFeeBps } from "@/lib/fee-rate";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import { intlLocaleFor } from "@/lib/public-date-locale";
import { intIsBetter } from "@/lib/pass-vs-plan";
import type { MatrixCell, MatrixData } from "@/lib/pricing-matrix";
import { streamCost } from "@/server/relay/domain/stream-cost";

const DIVISIONS = "divisions.per_competition.max";
const ENTRANTS = "entrants.per_division.max";
const COURTS = "streaming.courts_at_once.max";
const OWN_CHANNEL = "streaming.own_channel_free";
const STREAM_CREDITS = "streaming.credits.monthly";
const MAX_ACTIVE = "competitions.max_active";

/** One thing the pass gives that the plan does not, in the order the sentence reads. Each carries the PASS's own figure. */
export type PitchAxis =
  | { id: "size"; divisions: number; entrants: number | null }
  | { id: "courts"; n: number }
  | { id: "ownChannel" }
  | { id: "fee"; bps: number };

/** The pass's headline facts for the Community ticket: its size, whether streams to the organiser's own channel are free, and the one-off credits. */
export interface PassTicketLines {
  size: { divisions: number; entrants: number | null } | null;
  ownChannel: boolean;
  credits: number | null;
}

const cellOf = (matrix: MatrixData, feature: string, plan: string): MatrixCell | undefined => matrix[feature]?.[plan];

/** Is the pass's cell a better answer than the plan's, with both cells present? */
function intBeats(matrix: MatrixData, feature: string, passKey: string, planKey: string): boolean {
  const pass = cellOf(matrix, feature, passKey);
  const plan = cellOf(matrix, feature, planKey);
  return !!pass && !!plan && intIsBetter(feature, pass.int_value, plan.int_value);
}

/** The size the pass sells: a whole number of divisions (a division count has no words for "unlimited") and an entrants cell that is
 *  either a number or the NULL that means each format's own maximum. A cell it cannot read is no size at all. */
function passSize(matrix: MatrixData, passKey: string): { divisions: number; entrants: number | null } | null {
  const divisions = cellOf(matrix, DIVISIONS, passKey)?.int_value;
  const entrants = cellOf(matrix, ENTRANTS, passKey);
  if (typeof divisions !== "number" || !entrants) return null;
  if (entrants.int_value !== null && typeof entrants.int_value !== "number") return null;
  return { divisions, entrants: entrants.int_value };
}

/** "Unlimited streams to your own channel": the pass's cell READS true and the engine's own cost table agrees such a stream costs no credit
 *  (`streamCost`, the decision the go-live charge takes), so the promise cannot outlive the rule. */
function ownChannelIsFree(cell: MatrixCell | undefined): boolean {
  return cell?.bool_value === true && streamCost("own_channel", { ownChannelFree: true }).credits === 0;
}

/**
 * The axes where `passKey` beats `planKey`, in sentence order: size, courts, own channel, fee. Empty when the pass beats the plan nowhere (or
 * when what it beats cannot be printed), which is "no pitch". `planKey` is the RESOLVED plan (`orgPlanKey`), as everywhere a pass is sold.
 */
export function passPitchAxes(matrix: MatrixData, passKey: string, planKey: string): PitchAxis[] {
  const axes: PitchAxis[] = [];

  if (intBeats(matrix, DIVISIONS, passKey, planKey) || intBeats(matrix, ENTRANTS, passKey, planKey)) {
    const size = passSize(matrix, passKey);
    if (size) axes.push({ id: "size", ...size });
  }

  if (intBeats(matrix, COURTS, passKey, planKey)) {
    const n = cellOf(matrix, COURTS, passKey)?.int_value;
    if (typeof n === "number") axes.push({ id: "courts", n });
  }

  const planFlag = cellOf(matrix, OWN_CHANNEL, planKey);
  if (planFlag && planFlag.bool_value !== true && ownChannelIsFree(cellOf(matrix, OWN_CHANNEL, passKey))) axes.push({ id: "ownChannel" });

  if (intBeats(matrix, FEE_BPS_KEY, passKey, planKey)) {
    const bps = cellOf(matrix, FEE_BPS_KEY, passKey)?.int_value;
    if (isFeeBps(bps)) axes.push({ id: "fee", bps });
  }

  return axes;
}

/**
 * Does `planKey` put a number on active competitions? A pass lifts a competition out of that count (`assertActiveQuota` and the usage meter
 * both skip a passed one), so "a passed competition stops counting against your limit" is true only where there is a limit to be outside of:
 * the plan's own `competitions.max_active` cell holds a number. NULL is "no limit" (Pro), and a cell the table does not hold is not evidence
 * of one, so the clause is not claimed. Read from the table the page already loaded, never from the plan's name.
 */
export function planCapsActiveCompetitions(matrix: MatrixData | null, planKey: string): boolean {
  return typeof matrix?.[MAX_ACTIVE]?.[planKey]?.int_value === "number";
}

/** The ticket's facts, read from the pass's own cells. A cell it cannot read draws no line: no flag is never "unlimited", no row is no credits. */
export function passTicketLines(matrix: MatrixData, passKey: string): PassTicketLines {
  const credits = cellOf(matrix, STREAM_CREDITS, passKey)?.int_value;
  return {
    size: passSize(matrix, passKey),
    ownChannel: ownChannelIsFree(cellOf(matrix, OWN_CHANNEL, passKey)),
    credits: typeof credits === "number" && Number.isInteger(credits) && credits > 0 ? credits : null,
  };
}

/** The size as one phrase ("15 divisions × 128 teams or players"). Shared by the pitch's list and the ticket's first line. */
export function sizePhrase(dict: Dict, size: { divisions: number; entrants: number | null }): string {
  return size.entrants === null
    ? t(dict, "billing.pitch.sizeFormatMax", { divisions: size.divisions })
    : t(dict, "billing.pitch.size", { divisions: size.divisions, entrants: size.entrants });
}

function axisPhrase(dict: Dict, locale: Locale, axis: PitchAxis): string {
  switch (axis.id) {
    case "size":
      return sizePhrase(dict, axis);
    case "courts":
      return plural(dict, "billing.pitch.courts", axis.n, locale);
    case "ownChannel":
      return t(dict, "billing.pitch.ownChannel");
    case "fee":
      return t(dict, "billing.pitch.fee", { fee: feeNumber(axis.bps, locale) });
  }
}

/** One line of the ticket's comparison list: the axis, what the pass gives on it, and what the viewer's own plan gives on it (null when the plan's
 *  cell cannot be read: the line then names the pass's figure alone rather than a plan figure that is a guess). */
export interface PitchRow {
  id: PitchAxis["id"];
  label: string;
  pass: string;
  plan: string | null;
}

/**
 * The comparison list under the pitch sentence, one row per axis in `axes` (so one per axis the pass BEATS the plan on, in sentence order). Both
 * figures are read from the same plan table the axes came from: the pass's from the axis itself, the plan's from `planKey`'s own cells. The
 * own-channel row is the engine's cost rule (`streamCost`), not a cell: the pass waives the credit a stream to your own channel costs per match.
 */
export function pitchRows(dict: Dict, locale: Locale, matrix: MatrixData, planKey: string, axes: PitchAxis[]): PitchRow[] {
  return axes.map((axis): PitchRow => {
    switch (axis.id) {
      case "size": {
        const plan = passSize(matrix, planKey);
        return { id: axis.id, label: t(dict, "billing.pitch.row.size"), pass: sizePhrase(dict, axis), plan: plan ? sizePhrase(dict, plan) : null };
      }
      case "courts": {
        const plan = cellOf(matrix, COURTS, planKey)?.int_value;
        return { id: axis.id, label: t(dict, "billing.pitch.row.courts"), pass: String(axis.n), plan: typeof plan === "number" ? String(plan) : null };
      }
      case "ownChannel": {
        const credits = streamCost("own_channel", { ownChannelFree: false }).credits;
        return {
          id: axis.id,
          label: t(dict, "billing.pitch.row.ownChannel"),
          pass: t(dict, "billing.pitch.row.ownChannelPass"),
          plan: plural(dict, "billing.pitch.row.ownChannelPlan", credits, locale),
        };
      }
      case "fee": {
        const plan = cellOf(matrix, FEE_BPS_KEY, planKey)?.int_value;
        return {
          id: axis.id,
          label: t(dict, "billing.pitch.row.fee"),
          pass: t(dict, "billing.pitch.row.percent", { fee: feeNumber(axis.bps, locale) }),
          plan: isFeeBps(plan) ? t(dict, "billing.pitch.row.percent", { fee: feeNumber(plan, locale) }) : null,
        };
      }
    }
  });
}

/**
 * The pitch sentence: "Bigger event coming up? Add a pass to one competition: {the axes}." The list is joined by the language's own
 * conjunction (`Intl.ListFormat`), so English reads "A, B and C" and Spanish "A, B y C". Empty `axes` is the caller's mistake (there is no
 * pitch without an advantage), so it throws rather than print a sentence with a hole.
 */
export function pitchLead(dict: Dict, locale: Locale, axes: PitchAxis[]): string {
  if (axes.length === 0) throw new RangeError("pitchLead: no axis to pitch");
  const list = new Intl.ListFormat(intlLocaleFor(locale), { style: "long", type: "conjunction" }).format(
    axes.map((axis) => axisPhrase(dict, locale, axis)),
  );
  return t(dict, "billing.pitch.lead", { list });
}
