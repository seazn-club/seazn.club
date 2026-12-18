"use client";

// Precise move for the picked fixture: pick court + exact time, hit Move.
// The keyboard-accessible alternative to dragging since PROMPT-17; in v3 it
// rides the same pick state as tap-to-assign (v3/11 gap 11).
import { useMemo, useState } from "react";
import type { FeedLabelPair } from "@/lib/schedule-board";
import { isoFromZonedDateTime, zonedDateTimeInput } from "@/lib/zoned-datetime";
import { cardTitle, type BoardFixture } from "./types";
import { useMsg } from "@/components/i18n/dict-provider";
import { venueNounOf, venueWords } from "@/lib/venue";
import { DateTimeField } from "../shared/datetime-field";
import { dayTimesEvery } from "../shared/time-options";
import type { RowMinutes } from "./minute-layout";

export function MovePanel({
  fixture,
  courts,
  courtNames,
  venueCap = "Court",
  entrantNames,
  feedLabels,
  orgTz,
  rowMinutes,
  onMove,
  onRemove,
  onClose,
}: {
  fixture: BoardFixture;
  /** P9 scope item 5: entries are `courts.id` uuids when the board's own
   *  `cfg.courts` (real ids since P9 pass 1) supplied them — see
   *  `schedule-board.tsx`'s own `courts` memo for the (pre-existing, not
   *  this pass's to fix) caveat that a pre-cutover fixture's frozen
   *  `court_label` can still ride along in this array. Never rendered raw:
   *  `courtNames` resolves each entry to a display name. */
  courts: string[];
  /** id -> display name, built from the org's own venues/courts (P9 scope
   *  item 5). Optional: an entry with no mapping falls back to rendering
   *  the raw value, matching this panel's behaviour before `courtNames`
   *  existed — existing callers that don't pass it are unaffected. */
  courtNames?: Record<string, string>;
  venueCap?: string;
  entrantNames: Record<string, string>;
  feedLabels: Record<string, FeedLabelPair>;
  /**
   * The ORGANISATION's zone (`settings.orgTz`), the one clock the whole board speaks (#448): the panel seeds its value on it and reads
   * what is typed on it, never the browser's. REQUIRED, deliberately: a panel with no clock would store an instant the offset away.
   */
  orgTz: string;
  /** The grid's row size. Only the SUGGESTIONS follow it (one per row of the day); any minute can still be typed (exact times, Task 7). */
  rowMinutes: RowMinutes;
  /**
   * Called with the chosen start (an instant), the court, and `lock: true`: a match moved here is locked, so the automatic tools leave it
   * alone (owner, 2026-12-15: "moving a match here locks it"). Dragging a card, or placing a picked one on a row, does not lock.
   */
  onMove: (atIso: string, court: string | null, lock: boolean) => void;
  /** Take the card off the board: clears BOTH the time and the court, the
   *  shape `POST /api/v1/schedule/clear` already produces. The run sheet's
   *  own "Unschedule" clears only the time and leaves the court behind
   *  (`run-sheet-row.tsx`), which is how a fixture ends up with a court and
   *  no slot; this does not copy that. Undoable from the history panel, so
   *  it asks for no confirmation. */
  onRemove: () => void;
  onClose: () => void;
}) {
  const msg = useMsg();
  // THE WHOLE PANEL SPEAKS ONE CLOCK, and it is the venue's (#448): seeded from `orgTz`, read back on it. A browser-zone seed would show an
  // organiser working from another zone the venue's date with their own time, one control describing two timetables.
  const [when, setWhen] = useState(fixture.scheduled_at ? zonedDateTimeInput(fixture.scheduled_at, orgTz) : "");
  // P9 scope item 5: seeded from `court_id`, never `court_label` — the
  // latter is FROZEN and stays null on anything scheduled since the
  // cutover (usecases/schedule/ stopped writing it). `court_id` is what every
  // write path (`moveFixture`'s own `PatchFixture`, `.strict()`) actually
  // reads back, so seeding from it is what keeps the reopened panel's
  // preselected court in sync with reality.
  const [court, setCourt] = useState(fixture.court_id ?? courts[0] ?? "");

  // One suggestion per row of the grid, for the whole day: the times a drop would reach, offered as a convenience and never as a limit.
  const suggestions = useMemo(() => dayTimesEvery(rowMinutes), [rowMinutes]);
  // `null` until a date AND a time are both chosen (a blank or half-typed field): Move waits, rather than placing the match "now".
  const iso = when ? isoFromZonedDateTime(when, orgTz) : null;
  // A wall-clock time the venue never shows (the hour a clock change skips, such as 02:30 on the night it goes forward): reading it back on
  // the venue's clock gives another time, so the match would be stored at a time the organiser did not type. Move waits and says why.
  const noSuchTime = iso !== null && zonedDateTimeInput(iso, orgTz) !== when;

  return (
    <div
      role="dialog"
      // Fix round 3 (Important 3): both call sites below were missing the
      // `lookup` arg, so an unfilled slot's label fell through to cardTitle's
      // client-safe English default instead of this org's real locale, even
      // though `msg` (useMsg()) is right here.
      aria-label={msg("board.moveAria", { title: cardTitle(fixture, entrantNames, feedLabels, msg) })}
      className="flex flex-wrap items-end gap-3 rounded-lg border border-purple-100 bg-white p-3 shadow-sm"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="mr-1 flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-purple-700">
          {msg("board.moveLabel", { title: cardTitle(fixture, entrantNames, feedLabels, msg) })}
        </span>
        {/* 11px on white: slate-500 measures 4.35:1 here (below the 4.5:1 AA
            floor per the ai-diff-panel axe finding, 2026-08-09) — slate-600. */}
        <span className="text-[11px] text-slate-600">{msg("board.moveHint")}</span>
        {noSuchTime && (
          <span role="alert" data-testid="move-panel-no-such-time" className="text-[11px] font-semibold text-rose-700">
            {msg("board.moveNoSuchTime")}
          </span>
        )}
      </div>
      <div className="w-80 max-w-full">
        <DateTimeField
          kind="datetime-local"
          value={when}
          onChange={setWhen}
          label={msg("board.when")}
          options={suggestions}
          freeMinutes
        />
      </div>
      <label className="block">
        <span className="label">{venueWords(msg, venueNounOf(venueCap)).singularCap}</span>
        {/* `.select`'s own padding loses to `px-2 py-1 text-xs` under
            Tailwind's utilities layer (S13/#422 W11). `min-h-11` survives it. */}
        <select value={court} onChange={(e) => setCourt(e.target.value)} className="input min-h-11 px-2 py-1 text-xs">
          {courts.length === 0 && <option value="">{msg("board.unassigned")}</option>}
          {courts.map((c) => (
            <option key={c} value={c}>{courtNames?.[c] ?? c}</option>
          ))}
        </select>
      </label>
      <div className="ml-auto flex gap-2">
        {/* Leftmost of the three, away from the primary: Remove and Move are
            the same kind of decision about the same card, so they belong in
            one group, but the destructive one should not sit under the thumb
            reaching for Move. Not red-filled — this is reversible. */}
        <button
          type="button"
          data-testid="move-panel-remove"
          onClick={onRemove}
          className="btn btn-ghost px-3 py-1.5 text-xs text-rose-700"
        >
          {msg("board.remove")}
        </button>
        <button type="button" onClick={onClose} className="btn btn-ghost px-3 py-1.5 text-xs">
          {msg("board.cancel")}
        </button>
        <button
          type="button"
          data-testid="move-panel-move"
          disabled={iso === null || noSuchTime}
          // Resolved on the venue clock, matching the seed above. `new Date(when)` here would read the wall clock the organiser typed as
          // the BROWSER's, storing an instant the offset away from the time they chose. Locks when it gives the match a court: a lock on a match with no court pins nothing (see `onMove`).
          onClick={() => {
            if (iso !== null && !noSuchTime) onMove(iso, court || null, court !== "");
          }}
          className="btn btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
        >
          {msg("board.move")}
        </button>
      </div>
    </div>
  );
}
