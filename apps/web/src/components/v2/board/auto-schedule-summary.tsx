"use client";

// What Auto-schedule will use, said inside its own confirmation (batch Task 12, #96 and #206). There is no schedule
// form on the board: start, match length and courts live in the division's Settings and Courts tabs, and a third copy
// of them is not built. This block READS them (the division being scheduled, which on a competition board is not the
// first one), and links to where they are changed.
//
// The one rule that does not move: no court picked still means every court, on the server. What changes is that an
// organisation with MORE THAN ONE venue is asked first, because "every court" then spans places the organiser may never
// have meant to play at (a chess division landed on tennis courts). `needsCourtChoice` is that question; the court
// picker below it is the answer, saved before the run.
import Link from "next/link";
import { CourtMultiPicker, type Venue } from "@/components/v2/shared/court-multi-picker";
import { useCourtPickerCopy } from "@/components/v2/shared/court-picker-copy";
import { useMsg, useLocale } from "@/components/i18n/dict-provider";
import { venueNounOf, venueWords } from "@/lib/venue";
import { whenLabel } from "@/lib/when-label";

/** True when the confirmation has to ask: no court is picked for the division and the organisation has more than one
 *  venue. With one venue "no court picked" has a single meaning, and the run goes ahead as it always did. */
export function needsCourtChoice(i: { pickedCourtIds: readonly string[]; venueCount: number }): boolean {
  return i.pickedCourtIds.length === 0 && i.venueCount > 1;
}

/** The address of a division's schedule tab. The competition board lives one level up (`/o/{org}/c/{comp}/schedule`),
 *  so the division's own page is named from its slug; the division board already is that page. */
export function divisionTabHref(pathname: string, divisionSlug: string | undefined, tab: "settings" | "courts"): string {
  const base = pathname.replace(/\/schedule\/?$/, "");
  const own = divisionSlug === undefined || /\/d\/[^/]+$/.test(base) ? base : `${base}/d/${divisionSlug}`;
  return `${own}/schedule?tab=${tab}`;
}

export interface AutoScheduleSummaryProps {
  /** The division's stored start (an ISO instant), or null when none is set. */
  startAt: string | null;
  /** The zone the start is read in: the one the board draws that division's times in. */
  tz: string;
  matchMinutes: number;
  /** The picked courts' names, in the order Auto-schedule fills them. EMPTY means none is picked (and the organisation
   *  has a single venue): every court is used. `null` means the choice is being made right below, so the row is left
   *  out rather than say "all" over a picker. */
  courtNames: readonly string[] | null;
  /** The organisation has no court at all, so "all courts" would name nothing: the row says so and the link adds one. */
  noCourts?: boolean;
  /** The sport's playing-area word, capitalised ("Court", "Pitch"): the board's `venueCap`. */
  venueCap: string;
  settingsHref: string;
  courtsHref: string;
}

export function AutoScheduleSummary({
  startAt,
  tz,
  matchMinutes,
  courtNames,
  noCourts = false,
  venueCap,
  settingsHref,
  courtsHref,
}: AutoScheduleSummaryProps) {
  const msg = useMsg();
  const locale = useLocale();
  const words = venueWords(msg, venueNounOf(venueCap));
  const link = "inline-flex min-h-11 items-center font-medium text-purple-700 hover:underline";
  return (
    <div data-testid="auto-schedule-summary" className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
      <p className="text-xs font-semibold text-slate-700">{msg("board.autoSummary.heading")}</p>
      <ul className="space-y-0.5 text-slate-800">
        <li data-testid="auto-summary-start">
          {startAt === null ? msg("board.autoSummary.startNone") : msg("board.autoSummary.start", { when: whenLabel(startAt, locale, tz), tz })}
        </li>
        <li data-testid="auto-summary-length">{msg("board.autoSummary.length", { n: matchMinutes })}</li>
        {courtNames !== null && (
          <li data-testid="auto-summary-courts" className="[overflow-wrap:anywhere]">
            {courtNames.length === 0
              ? msg(noCourts ? "courtPicker.noCourts" : "board.autoSummary.courtsAll", { venues: words.plural })
              : msg("board.autoSummary.courts", { venues: words.pluralCap, names: courtNames.join(", ") })}
          </li>
        )}
      </ul>
      <p className="flex flex-wrap gap-x-4">
        <Link href={settingsHref} prefetch={false} data-testid="auto-summary-settings-link" className={link}>
          {msg("board.autoSummary.change")}
        </Link>
        {/* While the courts are being chosen right below, a link to where they are changed has nothing to add. */}
        {courtNames !== null && (
          <Link href={courtsHref} prefetch={false} data-testid="auto-summary-courts-link" className={link}>
            {noCourts ? msg("board.autoIssue.addCourts", { courts: words.plural }) : msg("board.autoSummary.changeCourts", { venues: words.plural })}
          </Link>
        )}
      </p>
    </div>
  );
}

/** The court picker the confirmation shows when `needsCourtChoice`: one line saying why it is asking, the picker, and
 *  the reason a save failed (nothing ran). Its test id is its own, because a settings card with the same picker can be
 *  on the page behind the dialog. */
export function AutoScheduleCourtChoice({
  venues,
  value,
  onChange,
  venueCap,
  maxSelected,
  canAddCourt,
  saving,
  error,
}: {
  venues: readonly Venue[];
  value: string[];
  onChange: (next: string[]) => void;
  venueCap: string;
  /** The plan's limit on courts (one without `scheduling.constraints`), the same one the division builder applies. */
  maxSelected: number | undefined;
  /** The person may add courts (an editor): an opened venue offers "+ Add court", so the first court of an empty venue
   *  need not wait for a trip to the Directory. */
  canAddCourt: boolean;
  saving: boolean;
  error: string | null;
}) {
  const msg = useMsg();
  const noun = venueNounOf(venueCap);
  const words = venueWords(msg, noun);
  const copy = useCourtPickerCopy(noun, { count: value.length, max: maxSelected });
  return (
    <div data-testid="auto-schedule-court-choice" className="space-y-3">
      <p>{msg("board.autoSummary.chooseWhy", { venues: words.plural })}</p>
      <CourtMultiPicker
        testId="auto-schedule-court-picker"
        hideEmptySelection
        venues={venues}
        value={value}
        onChange={onChange}
        disabled={saving}
        maxSelected={maxSelected}
        canAddCourt={canAddCourt}
        {...copy}
      />
      {error !== null && (
        <p role="alert" data-testid="auto-schedule-courts-error" className="rounded-md bg-red-50 px-3 py-2 text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
