"use client";
// Scorer sheets §4.4 — the organiser's print control. One button, "Print scoring QR sheets", and a pop-up (the house dialog)
// holding the choices and a Download button (owner, 2026-12-15: "if the QR sheet is clicked then a pop-up to choose and
// download"). There is no day or court control on the page itself: the schedule board puts the button beside Lock and Publish, on the
// division's schedule and the competition's alike (its `printSheets` prop). On the row from `md` the button is a QR icon and "QR
// sheets" (`short`); the full name stays its accessible name and its tooltip, and the pop-up's title. Inside Advanced on a phone it keeps
// its full name, with the icon.
// fetch, not a <form>: the response is a file, and an error must stay on this page as localised copy rather than navigating
// to a JSON body (the documents menu's rule, board/documents-menu.tsx).
// Hidden (by the page) for viewers and billing-frozen competitions. No plan gate: remote scoring, and so printing the links, is
// free on every plan. With nothing printable (no match has a time) there is no button at all.
// Day, then (when there is a choice) Division and Court: the competition page offers every division, the division page is fixed to
// its own division. The Court list follows the Day and Division picked: only courts with a printable match on that day in that
// division, so an ordinary pick never ends in "no matches". "All" is the first option and sends nothing, so the sheet is what it
// was before these selects existed.
// The pop-up stays open after a download, so one court's sheet and then the next can be fetched without reopening it; Close (or
// Escape) is its way out. A refusal, or the "left out" line, shows inside it.
import { useState } from "react";
import { QrCode } from "lucide-react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { ConfirmDialog } from "@/components/v2/confirm-dialog";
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

/** Is there anything to print? No day with a printable match, no button. The one rule: the button reads it, and so does a page that
 *  decides whether to make room for it. */
export function printOffered<P extends Pick<PrintSheetsProps, "days" | "defaultDay">>(
  p: P | undefined,
): p is P & { defaultDay: string } {
  return p !== undefined && p.days.length > 0 && p.defaultDay !== null;
}

/** Everything the button needs from the page; the schedule board takes it as one prop and hands it to the button. */
export interface PrintSheetsProps {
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
}

export function PrintScorerSheets({
  action,
  days,
  defaultDay,
  divisions = [],
  fixedDivisionId,
  courts,
  triggerClassName = "btn btn-ghost min-h-11",
  short = false,
  download = downloadBlob,
}: PrintSheetsProps & {
  /** The button's look: the board's row sizes it like Lock and Publish beside it. */
  triggerClassName?: string;
  /** The row's short word ("QR sheets") instead of the full name. The full name is then the accessible name and the tooltip. */
  short?: boolean;
  download?: (blob: Blob, filename: string) => void;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(defaultDay ?? "");
  const [pickedDivision, setPickedDivision] = useState("");
  const [pickedCourt, setPickedCourt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Not a refusal: the print worked, and this says what it left out. */
  const [note, setNote] = useState<string | null>(null);
  const offer = { days, defaultDay };
  if (!printOffered(offer)) return null;
  const firstDay = offer.defaultDay;
  // The page re-renders the lists when the board changes. A picked day, division
  // or court that is no longer on its list would leave the select SHOWING one
  // option (the browser falls back to the first) while the POST sent another — so
  // a pick only stands while it is still offered.
  const day = days.includes(picked) ? picked : firstDay;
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

  // The selects stack, full width: a pop-up is a column, and at 320 two selects side by side would each be a sliver.
  const label = "flex min-w-0 max-w-full flex-col gap-1 text-xs font-medium text-slate-600";
  return (
    <>
      <button
        type="button"
        data-testid="print-sheets-open"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          clearLines();
          setOpen(true);
        }}
        aria-label={short ? msg("sheets.print") : undefined}
        title={short ? msg("sheets.print") : undefined}
        className={triggerClassName}
      >
        <QrCode aria-hidden className="h-4 w-4 shrink-0" />
        {short ? msg("sheets.printShort") : msg("sheets.print")}
      </button>
      <ConfirmDialog
        open={open}
        testId="print-sheets"
        title={msg("sheets.print")}
        confirmLabel={busy ? msg("sheets.preparing") : msg("sheets.download")}
        confirmVariant="primary"
        cancelLabel={msg("sheets.close")}
        // "Download" is a whole phrase in French and Dutch: stacked, each button is the sheet's full width at 320.
        stackActions
        scrollBody
        busy={busy}
        onConfirm={() => void submit()}
        onCancel={() => setOpen(false)}
      >
        <div data-testid="print-sheets-choices" className="flex flex-col gap-3">
          <label className={label}>
            {msg("sheets.day")}
            <select
              data-testid="print-sheets-day"
              value={day}
              onChange={(e) => {
                setPicked(e.target.value);
                clearLines();
              }}
              className="select h-11 w-full min-w-0 py-0 text-sm"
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
            <label className={label}>
              {msg("sheets.division")}
              <select
                data-testid="print-sheets-division"
                value={division}
                onChange={(e) => {
                  setPickedDivision(e.target.value);
                  clearLines();
                }}
                className="select h-11 w-full min-w-0 py-0 text-sm"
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
            <label className={label}>
              {msg("sheets.court")}
              <select
                data-testid="print-sheets-court"
                value={court}
                onChange={(e) => {
                  setPickedCourt(e.target.value);
                  clearLines();
                }}
                className="select h-11 w-full min-w-0 py-0 text-sm"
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
        </div>
        {error && (
          <p data-testid="print-sheets-error" role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {note && !error && (
          <p data-testid="print-sheets-note" role="status" className="text-sm text-slate-600">
            {note}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
