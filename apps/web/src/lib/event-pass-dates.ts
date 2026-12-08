// The Event Pass's dates as a customer reads them (plan 2026-12-06 Task C2b; the sentences are the owner's, approved 2026-12-08).
//
// ONE line per pass state, finished on the SERVER and handed to the browser as plain strings. The browser never formats a date itself: two
// ICU builds disagree on small things ("Sept" against "Sep"), and a client that wrote its own date would print a different text from the
// server's and fail to hydrate. So the only thing a client component does with these is draw them.
//
//   waiting  "Your 30 days start at the first match. The pass ends 8 Mar 2027 at the latest."   (the stop: purchase + 90 days)
//   running  "Ends 11 Jan 2027, 10:05"                                                         (the first match + 30 days, or the stop)
//   soon     "Ends 11 Jan 2027, 10:05. Nothing is deleted when it ends."                       (running, in its last PASS_ENDING_SOON_DAYS)
//   ended    "Nothing is deleted. The pass ended on 11 Jan 2027, so your plan’s limits apply again."
//
// The figures in the sentences come from `event-pass-window.ts`, written as that many days in the language's own plural. The zone is the
// caller's: the organisation's venue zone, the one its other event times are printed in. Pure, with no `server-only`: a test or a client
// island may import it, though only the server calls it.
import { fmtPublicDate, fmtPublicDateTime } from "@/lib/format";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import {
  PASS_ENDING_SOON_DAYS,
  PASS_SAFETY_STOP_DAYS,
  PASS_WINDOW_DAYS,
  passStatusOfRow,
  type PassRowColumns,
  type PassStatus,
} from "@/lib/event-pass-window";
import { resolveVenueTz } from "@/lib/tz";

const DAY_MS = 24 * 3_600_000;

/** A piece of a line. The emphasised pieces are the ones the approved page sets in bold. */
export interface PassLineSegment {
  text: string;
  strong: boolean;
}

export interface PassLine {
  phase: "waiting" | "running" | "ended";
  /** A running pass in its last days: the line is drawn in amber. Never true for a pass that has not started or has ended. */
  soon: boolean;
  segments: PassLineSegment[];
}

/** The line as plain text: what a screen reader announces and a test compares. */
export function passLineText(line: PassLine): string {
  return line.segments.map((s) => s.text).join("");
}

const DATE_ONLY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE_ONLY, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/** A template with `{name}` slots, cut into segments: each slot named in `strong` is emphasised, everything else is not. */
function segmentsOf(template: string, vars: Record<string, string>, strong: readonly string[]): PassLineSegment[] {
  const out: PassLineSegment[] = [];
  let last = 0;
  for (const m of template.matchAll(/\{(\w+)\}/g)) {
    const value = vars[m[1]!];
    if (value === undefined) continue; // an unknown slot stays as written, the way `t()` leaves it
    if (m.index > last) out.push({ text: template.slice(last, m.index), strong: false });
    out.push({ text: value, strong: strong.includes(m[1]!) });
    last = m.index + m[0].length;
  }
  if (last < template.length) out.push({ text: template.slice(last), strong: false });
  return out;
}

/** `days` as that many days in the language's own plural, from the dictionary key family `key` (`pass.span.days` in the app's `ui` dictionary,
 *  `pricing.pass.span.days` in the marketing one: two dictionaries, the same two words). */
export function passDaysSpan(dict: Dict, locale: Locale, days: number, key: string = "pass.span.days"): string {
  return plural(dict, key, days, locale);
}

/** "30 days", in the language's own plural: the window a pass runs from its first match. */
export function passWindowSpan(dict: Dict, locale: Locale, key?: string): string {
  return passDaysSpan(dict, locale, PASS_WINDOW_DAYS, key);
}

/** "90 days", in the language's own plural: how long after the purchase a pass ends at the latest. */
export function passStopSpan(dict: Dict, locale: Locale, key?: string): string {
  return passDaysSpan(dict, locale, PASS_SAFETY_STOP_DAYS, key);
}

/** The two lengths of time a pass has, named so a caller does not type their words: `window` is PASS_WINDOW_DAYS (from the first match) and
 *  `stop` is PASS_SAFETY_STOP_DAYS (after the purchase, at the latest). */
export const PASS_SPAN = { window: "window", stop: "stop" } as const;
export type PassSpanKind = (typeof PASS_SPAN)[keyof typeof PASS_SPAN];

/** One of the pass's lengths of time in the language's own plural. */
export function passSpanFor(dict: Dict, locale: Locale, kind: PassSpanKind, key?: string): string {
  return kind === PASS_SPAN.window ? passWindowSpan(dict, locale, key) : passStopSpan(dict, locale, key);
}

export function passLine(input: { dict: Dict; locale: Locale; tz: string; status: PassStatus; now: Date }): PassLine | null {
  const { dict, locale, tz, status, now } = input;
  switch (status.kind) {
    case "none":
      return null;
    case "waiting": {
      // The first sentence is the emphasised one on the approved page; the second names the latest day, which no match can move.
      const lead = t(dict, "pass.dates.waiting.lead", { window: passWindowSpan(dict, locale) });
      const rest = segmentsOf(t(dict, "pass.dates.waiting.rest"), { date: fmtPublicDate(locale, tz, status.stopsAt, DATE_ONLY) }, []);
      return { phase: "waiting", soon: false, segments: [{ text: lead, strong: true }, { text: " ", strong: false }, ...rest] };
    }
    case "running": {
      const soon = status.endsAt.getTime() - now.getTime() <= PASS_ENDING_SOON_DAYS * DAY_MS;
      const sentence = t(dict, soon ? "pass.dates.runningSoon" : "pass.dates.running");
      return { phase: "running", soon, segments: segmentsOf(sentence, { date: fmtPublicDateTime(locale, tz, status.endsAt, DATE_TIME) }, ["date"]) };
    }
    case "ended":
      return {
        phase: "ended",
        soon: false,
        segments: segmentsOf(t(dict, "pass.dates.ended"), { date: fmtPublicDate(locale, tz, status.endedAt, DATE_ONLY) }, []),
      };
  }
}

/**
 * The line for a competition's pass row, as a screen that has read it (`readPassRow`) prints it: the status from the three pass columns, in
 * the organisation's venue zone. The one place a row becomes a line, shared by the competition layout (the paywall's ended card) and the
 * competition page (the entry beside the title), so the two cannot read the same row two ways.
 */
export function passLineOfRow(input: { dict: Dict; locale: Locale; row: PassRowColumns & { org_tz: string | null }; now: Date }): PassLine | null {
  const { dict, locale, row, now } = input;
  return passLine({ dict, locale, tz: resolveVenueTz(null, row.org_tz), status: passStatusOfRow(row), now });
}

/**
 * The tail of a purchase's line on Plan & Billing (the owner's section 3): "starts at the first match", "ends 11 Jan 2027", "ended 14 Oct 2026".
 * A date and no time, in the organisation's zone. Null where the competition holds no pass: a purchase list never asks that, but a status
 * `none` has no sentence and is answered rather than invented.
 */
export function passPurchaseWhen(input: { dict: Dict; locale: Locale; tz: string; status: PassStatus }): { phase: PassLine["phase"]; text: string } | null {
  const { dict, locale, tz, status } = input;
  switch (status.kind) {
    case "none":
      return null;
    case "waiting":
      return { phase: "waiting", text: t(dict, "billing.passes.starts") };
    case "running":
      return { phase: "running", text: t(dict, "billing.passes.ends", { date: fmtPublicDate(locale, tz, status.endsAt, DATE_ONLY) }) };
    case "ended":
      return { phase: "ended", text: t(dict, "billing.passes.endedOn", { date: fmtPublicDate(locale, tz, status.endedAt, DATE_ONLY) }) };
  }
}

/** A calendar day in the organisation's zone, the way the dates beside it are written. */
export function passDayText(locale: Locale, tz: string, at: Date | string): string {
  return fmtPublicDate(locale, tz, at, DATE_ONLY);
}
