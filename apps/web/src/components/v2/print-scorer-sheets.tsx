"use client";
// Scorer sheets §4.4 — the organiser's print control (owner ruling Q5, option
// A: an inline day select plus a Print button right of the schedule title,
// stacking under it on phones). fetch, not a <form>: the response is a file,
// and an error must stay on this page as localised copy rather than navigating
// to a JSON body (the documents menu's rule, board/documents-menu.tsx).
// Hidden (by the page) for viewers and billing-frozen competitions. No plan
// gate: remote scoring, and so printing the links, is free on every plan.
// Below md the choices fold behind one "Print scorer sheets" button, closed on
// load (owner, 2026-12-15): four controls under a title is a lot of phone for a
// thing done once a day. From md they are laid out exactly as before. One DOM:
// the body is hidden by `max-md:hidden`, never a second copy, and a refusal or
// "left out" line follows the body's fold.
// Day, then (when there is a choice) Division and Court: the competition page
// offers every division, the division page is fixed to its own division. The
// Court list follows the Day and Division picked: only courts with a printable
// match on that day in that division, so an ordinary pick never ends in "no
// matches". "All" is the first option and sends nothing, so the sheet is what it
// was before these selects existed.
import { useId, useState } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { dayLabel } from "@/lib/day-label";
import { downloadBlob } from "@/lib/download-blob";
import type { MessageKey } from "@/lib/messages";
import type { SheetCourt } from "@/lib/scorer-sheets";

/** A refusal's line, by what the organiser can do about it. Signed out and
 *  throttled reuse the scoring-link lines (device-link-copy.ts) — the
 *  organiser is in the same position whichever button they pressed. Anything
 *  unlisted is worth another try. */
const REFUSAL_BY_STATUS: Partial<Record<number, MessageKey>> = {
  401: "dlink.error.signedOut",
  402: "sheets.error.notAllowed",
  403: "sheets.error.notAllowed",
  429: "dlink.error.rateLimited",
};

function refusalKey(status: number, code: string | undefined): MessageKey {
  if (code === "NO_FIXTURES_ON_DAY") return "sheets.error.noFixtures";
  // A card's link could not be proven, so the whole sheet was refused (the
  // builder, usecases/scorer-sheets.ts). Keyed by code: its status is a 500.
  if (code === "SHEET_LINKS_INCOMPLETE") return "sheets.error.linksIncomplete";
  return REFUSAL_BY_STATUS[status] ?? "sheets.error.generic";
}

/** The POST body for one print: `null` (and "All") is left out, never sent as `null`. */
export function sheetRequestBody(i: { day: string; divisionId: string | null; courtId: string | null }): {
  date: string;
  divisionId?: string;
  courtId?: string;
} {
  return {
    date: i.day,
    ...(i.divisionId ? { divisionId: i.divisionId } : {}),
    ...(i.courtId ? { courtId: i.courtId } : {}),
  };
}

type Named = { id: string; name: string };

export function PrintScorerSheets({
  action,
  days,
  defaultDay,
  divisions = [],
  fixedDivisionId,
  courts,
  download = downloadBlob,
}: {
  /** `POST /api/v1/competitions/{id}/exports/scorer-sheets` (Task 8). */
  action: string;
  /** The org-clock days with something to print, ascending (`listSheetDays`). */
  days: readonly string[];
  /** Today on the org clock if it has fixtures, else the next day that does
   *  (`defaultSheetDay`). Computed by the page, never on this device. */
  defaultDay: string | null;
  /** Every division of the competition (competition page). The select needs a choice, so it shows from two. */
  divisions?: readonly Named[];
  /** The division page's own division: the Division select is not shown and this is what is sent. */
  fixedDivisionId?: string;
  /** The courts a printable match sits on (`listSheetCourts`), named as the sheet names them, each with the days and divisions it has matches on. None = no Court select. */
  courts: readonly SheetCourt[];
  download?: (blob: Blob, filename: string) => void;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const [picked, setPicked] = useState(defaultDay ?? "");
  const [pickedDivision, setPickedDivision] = useState("");
  const [pickedCourt, setPickedCourt] = useState("");
  const [busy, setBusy] = useState(false);
  /** The phone fold. Closed on every load; from md the body is always shown. */
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const [error, setError] = useState<string | null>(null);
  /** Not a refusal: the print worked, and this says what it left out. */
  const [note, setNote] = useState<string | null>(null);
  if (days.length === 0 || defaultDay === null) return null;
  // The page re-renders the lists when the board changes. A picked day, division
  // or court that is no longer on its list would leave the select SHOWING one
  // option (the browser falls back to the first) while the POST sent another — so
  // a pick only stands while it is still offered.
  const day = days.includes(picked) ? picked : defaultDay;
  const showDivision = fixedDivisionId === undefined && divisions.length > 1;
  const division = showDivision && divisions.some((d) => d.id === pickedDivision) ? pickedDivision : "";
  // The courts with a printable match on THIS day in THIS division (all of them when none is picked).
  const scope = fixedDivisionId ?? division;
  const offered = courts.filter((c) => c.on.some((p) => p.day === day && (scope === "" || p.divisionId === scope)));
  const court = offered.some((c) => c.id === pickedCourt) ? pickedCourt : "";
  // A pick changes what the last print said: its note (or refusal) no longer describes the screen.
  const clearLines = () => {
    setError(null);
    setNote(null);
  };

  async function submit() {
    // `disabled` stops a second tap in the browser; this stops a second call.
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          sheetRequestBody({ day, divisionId: fixedDivisionId ?? (division || null), courtId: court || null }),
        ),
      });
      if (!res.ok) {
        // The server's message is English prose; the organiser reads a
        // localised line chosen by the status and wire code.
        const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        setError(msg(refusalKey(res.status, code)));
        return;
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "scorer-sheets.pdf";
      download(await res.blob(), name);
      // A one-court sheet leaves the matches with no court off the page: say how many.
      const left = Number(res.headers.get("x-sheets-courtless-skipped") ?? 0);
      if (left > 0) setNote(plural("sheets.courtlessSkipped", left, { count: left }));
    } catch {
      setError(msg("sheets.error.generic"));
    } finally {
      setBusy(false);
    }
  }

  // Laid out by the page header's grid (schedule/page.tsx): the control row
  // beside the title, and a refusal in the row BELOW it — so the sentence can
  // neither widen the control nor move the title when it lands. The phone
  // toggle is `md:hidden`, so from md it takes no cell in that grid.
  const fold = open ? "" : "max-md:hidden";
  return (
    <>
      <button
        type="button"
        data-testid="print-sheets-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        className={`btn btn-ghost min-h-11 md:hidden ${open ? "bg-purple-100" : ""}`}
      >
        {msg("sheets.print")}
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`ms-1 h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      <div
        id={bodyId}
        data-testid="print-sheets"
        className={`flex min-w-0 max-w-full flex-wrap items-end gap-2 md:max-w-[26rem] xl:max-w-none ${fold}`}
      >
        <label className="flex min-w-0 max-w-full flex-col text-xs font-medium text-slate-600">
          {msg("sheets.day")}
          <select
            data-testid="print-sheets-day"
            value={day}
            onChange={(e) => {
              setPicked(e.target.value);
              clearLines();
            }}
            className="select mt-1 h-11 w-auto min-w-0 py-0 text-sm"
          >
            {days.map((d) => (
              <option key={d} value={d}>
                {/* Named exactly as the board's day tabs beside it name a day
                    (lib/day-label.ts), in the page's locale — never the
                    runtime's, which differs between server and browser. */}
                {dayLabel(d, locale)}
              </option>
            ))}
          </select>
        </label>
        {showDivision && (
          <label className="flex min-w-0 max-w-full flex-col text-xs font-medium text-slate-600">
            {msg("sheets.division")}
            <select
              data-testid="print-sheets-division"
              value={division}
              onChange={(e) => {
                setPickedDivision(e.target.value);
                clearLines();
              }}
              className="select mt-1 h-11 w-auto min-w-0 max-w-full py-0 text-sm md:max-w-[11rem]"
            >
              <option value="">{msg("sheets.allDivisions")}</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {courts.length > 0 && (
          <label className="flex min-w-0 max-w-full flex-col text-xs font-medium text-slate-600">
            {msg("sheets.court")}
            <select
              data-testid="print-sheets-court"
              value={court}
              onChange={(e) => {
                setPickedCourt(e.target.value);
                clearLines();
              }}
              className="select mt-1 h-11 w-auto min-w-0 max-w-full py-0 text-sm md:max-w-[11rem]"
            >
              <option value="">{msg("sheets.allCourts")}</option>
              {offered.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          data-testid="print-sheets-submit"
          onClick={() => void submit()}
          disabled={busy}
          className="btn btn-ghost h-11"
        >
          {busy ? (
            msg("sheets.preparing")
          ) : (
            <>
              {/* On a phone the button that opened this already says "Print scorer sheets". */}
              <span className="md:hidden">{msg("sheets.printShort")}</span>
              <span className="max-md:hidden">{msg("sheets.print")}</span>
            </>
          )}
        </button>
      </div>
      {/* `w-0 min-w-full`: as wide as its cell and no wider, so the sentence
          adds nothing to the column's intrinsic width. */}
      {error && (
        <p
          data-testid="print-sheets-error"
          role="alert"
          className={`w-0 min-w-full text-sm text-red-700 max-md:-mt-2 md:col-start-2 ${fold}`}
        >
          {error}
        </p>
      )}
      {note && !error && (
        <p
          data-testid="print-sheets-note"
          role="status"
          className={`w-0 min-w-full text-sm text-slate-600 max-md:-mt-2 md:col-start-2 ${fold}`}
        >
          {note}
        </p>
      )}
    </>
  );
}
