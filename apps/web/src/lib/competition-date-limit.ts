// No competition date more than five years ahead (P1 group 2, #35). One rule for the three forms and every server write
// that carries a competition date; client-safe, so the forms and the server cannot drift.
import { HttpError } from "@/lib/errors";
import { fmtPublicDate } from "@/lib/format";

/** The refusal's code; its `extra` names the field and the last day allowed. */
export const DATE_TOO_FAR = "DATE_TOO_FAR";

const YEARS_AHEAD = 5;

/** The last day a competition date may be: the UTC day of `now` plus five years. 29 February becomes 28. */
export function maxCompetitionDate(now: Date): string {
  const month = now.getUTCMonth();
  const day = month === 1 && now.getUTCDate() === 29 ? 28 : now.getUTCDate();
  return new Date(Date.UTC(now.getUTCFullYear() + YEARS_AHEAD, month, day)).toISOString().slice(0, 10);
}

/** A competition's two dates, as a form or a request carries them. A missing one is not checked. */
export interface CompetitionDates {
  starts_on?: string | null;
  ends_on?: string | null;
}

/** Which date is past `max`, or null when neither is. */
export function dateTooFar(dates: CompetitionDates, max: string): "starts_on" | "ends_on" | null {
  // A date input takes a year of five or six digits ("20260-01-01"), which sorts BEFORE "2031-…" as a string; a longer
  // value is a later year.
  const past = (d: string | null | undefined) => !!d && (d.length > max.length || d > max);
  if (past(dates.starts_on)) return "starts_on";
  return past(dates.ends_on) ? "ends_on" : null;
}

/** The server's refusal of a date past the limit. The message is for API callers: the screens word the code themselves. */
export function assertDatesWithinLimit(dates: CompetitionDates, now: Date = new Date()): void {
  const max = maxCompetitionDate(now);
  const field = dateTooFar(dates, max);
  if (field) throw new HttpError(422, `${field} can be no later than ${max}`, DATE_TOO_FAR, { field, max });
}

/** `max` as the `{date}` of `comp.validation.dateTooFar`, in the reader's language. */
export function maxDateLabel(locale: string, max: string): string {
  return fmtPublicDate(locale, "UTC", max, { day: "numeric", month: "short", year: "numeric" });
}
