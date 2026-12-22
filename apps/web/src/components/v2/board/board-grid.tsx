"use client";

// Board density mode (v3/04 §2): courts × time grid for one day. Empty rows
// are place targets — clickable and focusable, so drag-drop, tap-to-assign
// and keyboard placement all land on the same rows (v3/11 gap 11). Falls
// back to one "Unassigned venue" column when no courts are configured.
//
// EXACT TIMES (Task 6). A row is `rowMinutes` long and a match is drawn at the minute it really starts, for the minutes it really lasts
// (`minute-layout.ts`), not filed into the row its start falls in. Each court column is one `relative` box whose rows are plain
// stacked cells (the drop and tap-to-assign targets) and whose cards sit over them by `top`/`height`; two matches that overlap on a
// court share its width side by side (`overlapLanes`), so neither hides the other.
import { dayKey } from "@/lib/schedule-board";
import type { FeedLabelPair } from "@/lib/schedule-board";
import { FixtureBlock } from "./fixture-block";
import { timeLabel } from "@/lib/day-label";
import { zonedTimeInput } from "@/lib/zoned-datetime";
import { hhmmInTz } from "@seazn/engine/scheduling/tz";
import { divisionInk, divisionTint } from "@/lib/division-hue";
import { UNASSIGNED, type BoardConfig, type BoardConflict, type BoardFixture, type GhostBlock } from "./types";
import type { BoardRoundCode } from "./round-codes";
import { useMsg } from "@/components/i18n/dict-provider";
import type { MessageKey } from "@/lib/messages";
import { venueNounOf, venueWords } from "@/lib/venue";
import { overlaps, toMs } from "./use-disruption-signals";
import { cardBox, dropRowIndex, overlapLanes, rowPxFor, type RowMinutes } from "./minute-layout";

const MIN = 60_000;

export function BoardGrid({
  day,
  tz,
  slots,
  rowMinutes,
  courts,
  courtNames,
  fixtures,
  divisionNames,
  entrantNames,
  feedLabels,
  fixtureTitles,
  conflictsByFixture,
  canEdit,
  multi,
  pickedId,
  onPick,
  onPlace,
  onDropCard,
  onTogglePin,
  venueCap,
  highlightId,
  ghosts,
  blackouts = [],
  matchMinutes = rowMinutes,
  lengthOf: lengthOfProp,
  roundCodes,
  fill = false,
}: {
  /** The board is full screen (board-fullscreen.tsx): the grid is as tall as the room its parent gives it, not 70% of the window. */
  fill?: boolean;
  day: string;
  /** The ORGANISATION's zone (`settings.orgTz`): every row label, half-hour mark and aria time reads on it, never the browser's. */
  tz: string;
  /** Row starts, in order (`daySlots`), `rowMinutes` apart. The grid runs from the first to the end of the last row. */
  slots: number[];
  /** One row's length (5, 10, 15 or 30): how the minutes of the day are drawn, never the solver's own step. */
  rowMinutes: RowMinutes;
  /** Configured court ids (P9); empty → single unassigned column. Ordered by
   *  the organiser's own configured list — never re-sorted here. */
  courts: string[];
  /** P9 pass 4c item 1: id -> display name for every entry in `courts`
   *  (schedule-board.tsx's own `courtNamesById`, built from `venues` — reuse
   *  it, never build a second map). A column's own id is never rendered raw:
   *  falls back to the raw id only when a caller omits this prop or a court
   *  isn't in the map, same fallback MovePanel's dropdown already uses. */
  courtNames?: Record<string, string>;
  /** Fixtures scheduled on this day (court may be null → unassigned column). */
  fixtures: BoardFixture[];
  divisionNames: Record<string, string>;
  entrantNames: Record<string, string>;
  feedLabels: Record<string, FeedLabelPair>;
  /** Competition-wide fixture id -> title, for `FixtureBlock`'s conflict
   *  detail text (C3, 2026-08-13 design amendment). */
  fixtureTitles: Record<string, string>;
  conflictsByFixture: Record<string, BoardConflict[]>;
  canEdit: boolean;
  multi: boolean;
  pickedId: string | null;
  onPick: (fixtureId: string) => void;
  onPlace: (atIso: string, court: string | null) => void;
  onDropCard: (fixtureId: string, atIso: string, court: string | null) => void;
  onTogglePin: (f: BoardFixture) => void;
  venueCap: string;
  highlightId: string | null;
  /** When set, an AI proposal is on screen: the grid swaps its live fixtures for
   *  the proposed layout as read-only ghost blocks (design §3). */
  ghosts?: GhostBlock[] | null;
  /** Blackout windows from the board's own config (v3/04 board redesign) —
   *  highlighted on the grid, never disabled: the server treats a blackout as
   *  a warning (`warn.blackout`), not a rejection, so the client must not
   *  refuse what the server allows. */
  blackouts?: BoardConfig["blackouts"];
  /** A placed fixture's real duration. It sizes each card (`cardBox`), decides which cards overlap, and is the span `inBlackout` checks, so
   *  a blackout that starts partway through a match still hatches the row it was placed on. One length for the whole board today; the
   *  per-stage match length (a later task) is the one place `lengthOf` below changes. Defaults to the row's length for a caller that
   *  does not pass it. */
  matchMinutes?: number;
  /** One fixture's length by id (its division's, or its stage's in a later task). Defaults to `matchMinutes` for every card. */
  lengthOf?: (fixtureId: string) => number;
  /** The board's one knockout round-code map (board/round-codes.ts). */
  roundCodes: ReadonlyMap<string, BoardRoundCode>;
}) {
  const msg = useMsg();
  const columns: (string | null)[] = courts.length > 0 ? courts : [null];
  const showGhosts = ghosts != null;

  // ONE ROW HEIGHT PER ROW SIZE (`rowPxFor`), set inline: the geometry below is arithmetic on it, so it can never be left to what a cell's
  // content happens to need. Finer rows are shorter but stay a real target (WCAG 2.5.8), coarser ones taller so a match keeps its two lines.
  const rowPx = rowPxFor(rowMinutes);
  const rowMs = rowMinutes * MIN;
  const gridFromMs = slots[0] ?? 0;
  const gridToMs = slots.length > 0 ? slots[slots.length - 1]! + rowMs : gridFromMs;
  const bodyPx = slots.length * rowPx;
  /** One match's length, per card, and nowhere else. */
  const lengthOf = (id: string): number => lengthOfProp?.(id) ?? matchMinutes;
  // At a fine row size, labelling every row in full ("09:00 09:05 09:10 …") is noise that buries the anchors, so half-hour marks stay dark
  // and the rows between them recede. A row that HOLDS something is always dark whatever the clock says: muting the one label the
  // organiser is reading a card against was the first thing that went wrong when this was purely time-based.
  const inRow = (at: number, t: number) => at >= t && at < t + rowMs;
  const occupied = (t: number) =>
    showGhosts
      ? ghosts.some((g) => inRow(g.at, t))
      : fixtures.some((f) => inRow(new Date(f.scheduled_at as string).getTime(), t));
  const onHalfHour = (t: number) => Number(hhmmInTz(t, tz).slice(3)) % 30 === 0;
  const isMajor = (t: number) => onHalfHour(t) || occupied(t);
  const inBlackout = (t: number, court: string | null) => {
    for (const b of blackouts) {
      if (b.court != null && b.court !== court) continue;
      const bFrom = toMs(b.from);
      const bTo = toMs(b.to);
      if (Number.isNaN(bFrom) || Number.isNaN(bTo)) continue;
      if (overlaps(t, t + (pickedId ? lengthOf(pickedId) : matchMinutes) * MIN, bFrom, bTo)) return b;
    }
    return null;
  };

  return (
    // Bounded VERTICALLY as well as horizontally: a fine row size is legitimately
    // hundreds of rows, and letting them stretch the page scrolls the court
    // headers off the top, which is the one thing a grid cannot afford. The
    // header is sticky inside this container so it survives that scroll.
    // The fade sits on a wrapper that does not scroll: on the scroller itself it scrolled with the content and crossed a column.
    // Full screen (`fill`): capped at the column's height instead, which the board stretches to whatever the window leaves.
    <div className={`scroll-x-fade rounded-lg border border-slate-200 bg-white${fill ? " flex max-h-full flex-col" : ""}`}>
      <div className={`scroll-x overflow-y-auto rounded-lg ${fill ? "min-h-0" : "max-h-[70vh]"}`}>
      <table className="w-full border-collapse text-xs" aria-label={msg("board.grid.aria", { day })}>
        <thead>
          <tr>
            <th className="app-display sticky top-0 z-10 w-16 border-b border-slate-200 bg-slate-50 px-2 py-2 text-left text-[10px] font-bold text-slate-400">
              {msg("board.grid.time")}
            </th>
            {columns.map((c) => (
              <th
                key={c ?? UNASSIGNED}
                className="app-display sticky top-0 z-10 min-w-36 border-b-2 border-purple-200 border-l border-l-slate-200 bg-slate-50 px-2 py-2 text-left text-[11px] font-bold text-slate-800"
              >
                {c ? (courtNames?.[c] ?? c) : msg("board.grid.unassignedCol", { venue: venueWords(msg, venueNounOf(venueCap)).singular })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="p-0 align-top">
              <div style={{ height: bodyPx }}>
                {slots.map((t) => (
                  <div
                    key={t}
                    data-row-label={timeLabel(t, tz)}
                    aria-hidden
                    style={{ height: rowPx }}
                    className={`border-b px-2 pt-1 tabular-nums ${onHalfHour(t + rowMs) ? "border-slate-200" : "border-slate-100"} ${
                      isMajor(t) ? "text-slate-500" : "text-slate-300"
                    }`}
                  >
                    {timeLabel(t, tz)}
                  </div>
                ))}
              </div>
            </td>
            {columns.map((court) => {
              const sameCol = (c: string | null) => (court === null ? c === null : c === court);
              // P9 pass 4a: column identity is court_id — court_label is
              // frozen legacy (null for anything scheduled since the
              // cutover), so filtering on it collapsed every court into
              // the unassigned column.
              // In time order: Tab and a screen reader walk a column top to bottom, not in stage and round order.
              const cards = showGhosts
                ? []
                : fixtures
                    .filter((f) => sameCol(f.court_id))
                    .sort((a, b) => new Date(a.scheduled_at as string).getTime() - new Date(b.scheduled_at as string).getTime());
              const cardGhosts = showGhosts ? ghosts!.filter((g) => sameCol(g.court)) : [];
              const blocks = [
                ...cards.map((f) => ({ id: f.id, startMs: new Date(f.scheduled_at as string).getTime(), minutes: lengthOf(f.id) })),
                ...cardGhosts.map((g) => ({ id: g.id, startMs: g.at, minutes: lengthOf(g.id) })),
              ];
              const lanes = overlapLanes(blocks.map((b) => ({ id: b.id, startMs: b.startMs, endMs: b.startMs + b.minutes * MIN })));
              const boxOf = (id: string) => {
                const b = blocks.find((x) => x.id === id)!;
                const box = cardBox({ startMs: b.startMs, matchMinutes: b.minutes, gridFromMs, gridToMs, rowMinutes, rowPx });
                const lane = lanes.get(id) ?? { lane: 0, lanes: 1 };
                return box === null
                  ? null
                  : {
                      top: box.topPx,
                      height: box.heightPx,
                      left: `${(lane.lane / lane.lanes) * 100}%`,
                      width: `${100 / lane.lanes}%`,
                    };
              };
              // A row a card sits in is not a place target (as before: a cell holding a card had no button), so a tap or a Tab can
              // never land under a card.
              const rowTaken = (t: number) => blocks.some((b) => b.startMs < t + rowMs && b.startMs + b.minutes * MIN > t);
              return (
                <td key={court ?? UNASSIGNED} className="border-l border-slate-100 p-0 align-top">
                  <div
                    className="relative"
                    style={{ height: bodyPx }}
                    onDragOver={canEdit && !showGhosts ? (e) => e.preventDefault() : undefined}
                    onDrop={
                      canEdit && !showGhosts
                        ? (e) => {
                            e.preventDefault();
                            const fid = e.dataTransfer.getData("text/fixture");
                            if (!fid) return;
                            // The row the dragged card's TOP lands in (the pointer minus where the card was grabbed), whatever it is over:
                            // a card dropped on another card's lower half still names that row, not the row the other card starts in.
                            const at = dropRowIndex(
                              e.clientY,
                              Number(e.dataTransfer.getData("text/grab-offset")),
                              e.currentTarget.getBoundingClientRect().top,
                              rowPx,
                              slots.length,
                            );
                            if (at >= 0) onDropCard(fid, new Date(slots[at]!).toISOString(), court);
                          }
                        : undefined
                    }
                  >
                    {slots.map((t) => {
                      const iso = new Date(t).toISOString();
                      const taken = rowTaken(t);
                      const blackout = !showGhosts && canEdit && !taken ? inBlackout(t, court) : null;
                      const showPlace = !showGhosts && canEdit && !taken && (pickedId !== null || blackout !== null);
                      return (
                        <div
                          key={t}
                          data-slot={iso}
                          style={{ height: rowPx }}
                          className={`border-b px-1 ${onHalfHour(t + rowMs) ? "border-slate-200" : "border-slate-100"}`}
                        >
                          {showPlace && (
                            <button
                              type="button"
                              // Blacked-out slots are "always visible" for sighted
                              // users regardless of pick state (they're map info,
                              // not a picked-state hint) — a keyboard/AT user needs
                              // the same discoverability, so this cell stays
                              // reachable even with nothing picked. `aria-disabled`
                              // (not native `disabled`) is what keeps it focusable
                              // while still announcing "not actionable yet"; the
                              // guard below is what keeps a stray Enter/Space from
                              // placing nothing.
                              onClick={() => {
                                if (pickedId) onPlace(iso, court);
                              }}
                              aria-label={
                                blackout
                                  ? blackout.court
                                    ? msg("board.grid.blackoutAriaCourt", {
                                        time: timeLabel(t, tz),
                                        court: courtNames?.[blackout.court] ?? blackout.court,
                                      })
                                    : msg("board.grid.blackoutAriaVenue", { time: timeLabel(t, tz) })
                                  : court
                                    ? msg("board.grid.placeAriaCourt", {
                                        time: timeLabel(t, tz),
                                        court: courtNames?.[court] ?? court,
                                      })
                                    : msg("board.grid.placeAriaUnassigned", { time: timeLabel(t, tz) })
                              }
                              className={`h-full w-full rounded font-bold uppercase tracking-wide transition ${
                                blackout
                                  ? "board-blackout text-[8px] text-slate-400 hover:bg-purple-50 hover:text-purple-600"
                                  : "grid place-items-center text-base leading-none text-transparent hover:bg-purple-50 hover:text-purple-600 focus-visible:bg-purple-50 focus-visible:text-purple-600"
                              }`}
                              tabIndex={pickedId || blackout ? 0 : -1}
                              disabled={!pickedId && !blackout}
                              aria-disabled={!pickedId && blackout ? true : undefined}
                              data-blackout={blackout ? "true" : undefined}
                            >
                              {/* A plain "+" and not an icon: at 5-minute rows a picked match puts a button in every free row of every court
                                  (1,300 on a full day of 8 courts), and an svg in each one tripled the page's elements. */}
                              {blackout ? msg("board.conflict.warn.blackout") : "+"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {/* AI proposal on screen: read-only ghost preview (§3). */}
                    {cardGhosts.map((g) => {
                      const box = boxOf(g.id);
                      return box === null ? null : (
                        <div key={g.id} className="absolute px-0.5" style={box}>
                          <GhostBlockView ghost={g} msg={msg} tz={tz} />
                        </div>
                      );
                    })}
                    {cards.map((f) => {
                      const box = boxOf(f.id);
                      return box === null ? null : (
                        <div
                          key={f.id}
                          data-card-box={f.id}
                          className={`absolute px-0.5 ${highlightId === f.id ? "animate-pulse" : ""}`}
                          style={box}
                        >
                          <FixtureBlock
                            fixture={f}
                            divisionName={divisionNames[f.division_id] ?? ""}
                            showDivision={multi}
                            entrantNames={entrantNames}
                            feedLabels={feedLabels}
                            fixtureTitles={fixtureTitles}
                            conflicts={conflictsByFixture[f.id] ?? []}
                            canEdit={canEdit}
                            picked={pickedId === f.id}
                            onPick={() => onPick(f.id)}
                            onTogglePin={() => onTogglePin(f)}
                            // The STORED start, on the organisation's clock — the row says roughly when, the card says exactly.
                            time={zonedTimeInput(f.scheduled_at as string, tz)}
                            roundCode={roundCodes.get(f.id)}
                            fill
                          />
                        </div>
                      );
                    })}
                  </div>
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
      </div>
    </div>
  );
}

/** Fixtures scheduled on `day` (time set; court may be null). */
export function fixturesOn(fixtures: BoardFixture[], day: string, tz: string): BoardFixture[] {
  return fixtures.filter(
    (f) => f.scheduled_at !== null && dayKey(f.scheduled_at as string, tz) === day,
  );
}

// The state-palette styling for each ghost tone (design §1). Translucent + dashed
// throughout so a proposal never reads as committed placement.
const GHOST_TONE: Record<GhostBlock["tone"], string> = {
  moved: "border-amber-400 bg-amber-50/70 text-amber-900",
  placed: "border-teal-400 bg-teal-50/70 text-teal-900",
  blocking: "border-red-400 bg-red-50/80 text-red-900",
  unchanged: "border-slate-300 bg-slate-50/60 text-slate-500 opacity-70",
};

/** One proposal ghost: dashed + translucent, tone-coloured, ≥40px, code + JR/Final
 *  marker + matchup + time only. Provenance stays in the diff list (§3). */
function GhostBlockView({ ghost, msg, tz }: { ghost: GhostBlock; msg: (k: MessageKey, v?: Record<string, string | number>) => string; tz: string }) {
  const marker = ghost.isFinal ? "FINAL" : ghost.isJunior ? "JR" : null;
  return (
    <div
      data-ghost-id={ghost.id}
      aria-label={msg("board.ai.ghost.aria", { code: ghost.code, matchup: ghost.matchup, time: timeLabel(ghost.at, tz) })}
      className={`h-full overflow-hidden rounded border border-dashed px-1.5 py-1 text-[11px] leading-tight ${GHOST_TONE[ghost.tone]} ${
        ghost.pulse ? "animate-pulse ring-2 ring-red-400" : ""
      }`}
    >
      <div className="flex items-center gap-1">
        <span className="font-mono text-[10px] font-semibold">{ghost.code}</span>
        {/* Joint proposals only: the same division chip the real cards wear, so
            a repainted competition board still reads as several divisions. */}
        {ghost.division && (
          <span
            title={ghost.division.name}
            className="shrink-0 truncate rounded px-1 text-[9px] font-semibold"
            style={{
              backgroundColor: divisionTint(ghost.division.id),
              color: divisionInk(ghost.division.id),
            }}
          >
            {ghost.division.name}
          </span>
        )}
        {marker && (
          <span
            className={`shrink-0 rounded px-1 text-[8px] font-bold leading-tight ${
              ghost.isFinal ? "bg-purple-200/70 text-purple-800" : "bg-sky-200/70 text-sky-800"
            }`}
          >
            {marker}
          </span>
        )}
        <span className="ml-auto shrink-0 tabular-nums text-[9px] opacity-80">{timeLabel(ghost.at, tz)}</span>
      </div>
      <p title={ghost.matchup} className="mt-0.5 truncate font-medium">{ghost.matchup}</p>
    </div>
  );
}
