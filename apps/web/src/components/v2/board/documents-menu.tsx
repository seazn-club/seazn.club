"use client";

import { useEffect, useRef, useState } from "react";
// Documents menu (v12 task 15): one control on the schedule board that
// surfaces every matchday document instead of the single "Print schedule"
// timetable link it replaces. A native <details>/<summary> disclosure —
// keyboard-focusable and togglable out of the box, and (unlike a JS-driven
// popover) its content stays in the static DOM even while closed, which is
// what makes it trivially testable with renderToStaticMarkup (see the
// sibling stages-panel-*.test.tsx files for the same pattern). Each row is a
// raw file-download link (not a client <Link>), matching how every other
// export button in this codebase links straight to the /api/v1 route.
import { ChevronDown, FileText } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { downloadBlob } from "@/lib/download-blob";

/** Should a pointerdown on `target` dismiss the menu? Extracted so the rule is
 *  testable: this workspace runs vitest with environment "node" and has no
 *  jsdom, so the effect that consumes it cannot be exercised directly. */
export function dismissesMenu(
  root: { open: boolean; contains: (n: Node) => boolean } | null,
  target: Node,
): boolean {
  if (!root?.open) return false;
  return !root.contains(target);
}

/** Wire codes for "this document does not apply to this competition yet",
 *  which are a normal state rather than a failure and so are worth saying in
 *  the organiser's own language. Anything absent from this map falls back to
 *  the server's English message — never to a generic error, which would throw
 *  away detail the server took trouble to provide. */
type DocErrorKey = "documents.ticketsUnavailable" | "documents.bracketUnavailable" | "documents.standingsUnavailable";
const DOC_ERROR_KEYS: Record<string, DocErrorKey> = {
  TICKETS_NOT_AVAILABLE: "documents.ticketsUnavailable",
  BRACKET_NOT_AVAILABLE: "documents.bracketUnavailable",
  // W2d concern 2: only level (nothing counted) or empty tables are stored yet — the export prints no places.
  STANDINGS_NOT_AVAILABLE: "documents.standingsUnavailable",
};

export function localisedDocError(
  code: string | undefined,
  msg: (key: DocErrorKey) => string,
): string | null {
  const key = code ? DOC_ERROR_KEYS[code] : undefined;
  return key ? msg(key) : null;
}

/** One place builds the URL, so the busy-state comparison can never drift
 *  from the URL the download actually requests. */
function docUrl(row: DocRow, format: "pdf" | "xlsx"): string {
  return `${row.base}?format=${format}${row.params ? `&${row.params}` : ""}`;
}

interface DocRow {
  label: string;
  base: string;
  /** Admit tickets only ship as PDF — no spreadsheet edition. */
  xlsx: boolean;
  /** Participants is the mirror case: a spreadsheet with no print edition. */
  pdf?: boolean;
  /** Extra query the endpoint needs — standings wants landscape paper. */
  params?: string;
}

export function DocumentsMenu({
  divisionId,
  competitionId,
}: {
  divisionId: string;
  competitionId: string;
}) {
  const msg = useMsg();
  // F3: downloads go through fetch so an error becomes an inline message —
  // never a raw JSON envelope in the browser tab.
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // A bare <details> only ever toggles from its own <summary>, so the menu sat
  // open over the fixtures list until you went back and clicked the trigger
  // again. Close it the way every other popover here does — pointerdown
  // outside, or Escape. The listeners are only attached while it is open, and
  // the markup stays static either way so renderToStaticMarkup tests still see
  // every row.
  const rootRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = () => {
      if (rootRef.current) rootRef.current.open = false;
    };
    const onDown = (e: PointerEvent) => {
      if (dismissesMenu(rootRef.current, e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  async function download(row: DocRow, format: "pdf" | "xlsx") {
    const url = docUrl(row, format);
    setBusy(url);
    setErrors((e) => ({ ...e, [row.base]: undefined as never }));
    try {
      const res = await fetch(url);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { error?: { message?: string; code?: string } }
          | null;
        // The server has no i18n (every HttpError message is English prose),
        // so a document that is merely INAPPLICABLE — as opposed to broken —
        // is localised here off its wire code, with the server's message kept
        // as the fallback for anything unmapped. Same shape as
        // lib/seeding-error.ts and lib/schedule-error.ts.
        const localised = localisedDocError(body?.error?.code, msg);
        setErrors((e) => ({
          ...e,
          [row.base]: localised ?? body?.error?.message ?? msg("documents.error"),
        }));
        return;
      }
      downloadBlob(await res.blob(), `${row.base.split("/").pop()}.${format}`);
    } catch {
      setErrors((e) => ({ ...e, [row.base]: msg("documents.error") }));
    } finally {
      setBusy(null);
    }
  }

  const rows: DocRow[] = [
    {
      label: msg("documents.orderOfPlay"),
      base: `/api/v1/divisions/${divisionId}/exports/timetable`,
      xlsx: true,
    },
    {
      label: msg("documents.matchSheets"),
      base: `/api/v1/divisions/${divisionId}/exports/scoresheet`,
      xlsx: true,
      // One printed stack per court, to hand each court's official. A no-op on
      // a single-court division (one group, no breaks), and only worth having
      // now that per_pitch groups by court instead of breaking on every court
      // change in round order.
      params: "pageBreaks=per_pitch",
    },
    {
      label: msg("documents.rota"),
      base: `/api/v1/divisions/${divisionId}/exports/officials_rota`,
      xlsx: true,
    },
    {
      label: msg("documents.tickets"),
      base: `/api/v1/competitions/${competitionId}/exports/tickets`,
      xlsx: false,
      // Not gated on a confirmed-registrations count, deliberately. The row
      // right below (Bracket poster) already has the identical shape — 422s
      // BRACKET_NOT_AVAILABLE until a knockout stage exists — and was never
      // gated either: this menu's established pattern is "always offer it,
      // explain inline if it doesn't apply yet", not "pre-compute
      // applicability and hide the row". Doing that here would cost a new
      // registrations-count query, fetched at the division page and threaded
      // through StagesPanel's props into this component, to save one click
      // that already ends in a clear, localised answer either way
      // (localisedDocError below). Smaller to leave it, and it keeps the
      // control always reachable for an organiser who registers entrants
      // later and comes back to print tickets.
    },
    {
      // PROMPT-62 §4 — landscape results poster (422s until a knockout exists).
      label: msg("documents.bracket"),
      base: `/api/v1/divisions/${divisionId}/exports/bracket`,
      xlsx: false,
    },
    // Moved off the schedule page header, which carried its own row of five
    // export buttons. Two of those (timetable, scoresheet) already lived here;
    // these three did not, so they come across rather than disappear.
    {
      label: msg("documents.rosters"),
      base: `/api/v1/divisions/${divisionId}/exports/roster`,
      xlsx: false,
    },
    {
      label: msg("documents.standings"),
      base: `/api/v1/divisions/${divisionId}/exports/standings`,
      xlsx: false,
      params: "landscape=true",
    },
    {
      label: msg("documents.participants"),
      base: `/api/v1/divisions/${divisionId}/exports/participants`,
      xlsx: true,
      pdf: false,
    },
  ];

  return (
    // #170: the second button of the fixtures bar (documents-menu's one mount). On a phone the menu positions against the bar, the
    // nearest positioned box, so it spans the bar and never runs off the screen; from `md` it hangs under the button's right edge.
    <details ref={rootRef} className="group max-md:flex-auto md:relative">
      <summary
        className="inline-flex min-h-11 w-full cursor-pointer list-none items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-600 group-open:border-purple-200 group-open:bg-purple-50 group-open:text-purple-800 max-md:gap-1 max-md:px-1.5 [&::-webkit-details-marker]:hidden"
        data-testid="documents-menu-trigger"
      >
        <FileText aria-hidden className="h-4 w-4 shrink-0" />
        {msg("documents.title")}
        <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div
        role="menu"
        aria-label={msg("documents.title")}
        className="absolute top-full z-20 mt-1 rounded-xl border border-purple-100 bg-white py-1 shadow-lg max-md:inset-x-0 md:right-0 md:w-64"
      >
        {rows.map((row) => (
          <div key={row.label} className="px-3 py-2 text-sm text-slate-700">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">{row.label}</span>
              <span className="flex shrink-0 items-center gap-2 text-xs font-medium">
                {row.pdf !== false && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy === docUrl(row, "pdf")}
                    onClick={() => void download(row, "pdf")}
                    className="text-purple-700 hover:underline focus-visible:underline disabled:text-slate-300"
                  >
                    {msg("documents.pdf")}
                  </button>
                )}
                {row.xlsx && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy === docUrl(row, "xlsx")}
                    onClick={() => void download(row, "xlsx")}
                    className="text-purple-700 hover:underline focus-visible:underline disabled:text-slate-300"
                  >
                    {msg("documents.xlsx")}
                  </button>
                )}
              </span>
            </div>
            {errors[row.base] !== undefined && (
              <p role="alert" className="mt-1 text-xs text-amber-700">
                {errors[row.base]}
              </p>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
