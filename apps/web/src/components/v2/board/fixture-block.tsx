"use client";

// One fixture block (v3/04 §2): 6px division hue bar + division-tint wash,
// short-code chip, a small icon badge when a violation touches it, lucide
// pin/lock affordance, and a single pick/place mechanism that serves mouse,
// touch and keyboard alike.
import { divisionAccent, divisionHue, divisionShortCode, divisionTint } from "@/lib/division-hue";
import type { FeedLabelPair } from "@/lib/schedule-board";
import { CONFLICT_LABEL, boardMovable, cardSides, cardTitle, type BoardConflict, type BoardFixture } from "./types";
import { cardLook, winnerSide } from "./card-look";
import { formatBoardConflictDetail, roundOrderText } from "./conflict-detail-format";
import { plainRoundCode, type BoardRoundCode } from "./round-codes";
import { RoundCodeChip } from "./round-code-chip";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import type { MessageKey } from "@/lib/messages";
import { AlertTriangle, Lock, Pin } from "lucide-react";

/** The live mark: the house live look (`PHASE_CLASS.in_play` in desk/phase-pill.tsx, the pulsing lime dot of `StatusChip`)
 *  beside the status word. Shared with the week list so the two cards cannot disagree. */
export function LiveMark({ label }: { label: string }) {
  return (
    <span data-testid="board-live-mark" className="inline-flex items-center gap-1 rounded-full bg-[#170b3b] px-1.5 font-semibold text-lime-400">
      <span aria-hidden className="chip-pulse-dot h-1.5 w-1.5 rounded-full bg-lime-400" />
      {label}
    </span>
  );
}

/** A finished card's two names, the winner's the darker one (design spec section 7). Anything else, or a result that names
 *  nobody, is the plain one-string title. */
export function CardNames({
  fixture,
  title,
  sides,
  finished,
}: {
  fixture: BoardFixture;
  title: string;
  sides: { home: string; vs: string; away: string };
  finished: boolean;
}) {
  const winner = finished ? winnerSide(fixture) : null;
  if (winner === null) return <>{title}</>;
  const won = "font-semibold text-slate-800";
  return (
    <>
      <span className={winner === "home" ? won : undefined}>{sides.home}</span> {sides.vs}{" "}
      <span className={winner === "away" ? won : undefined}>{sides.away}</span>
    </>
  );
}

export function FixtureBlock({
  fixture,
  divisionName,
  showDivision,
  entrantNames,
  feedLabels,
  fixtureTitles,
  conflicts,
  canEdit,
  picked,
  onPick,
  onTogglePin,
  time,
  roundCode,
  fill = false,
}: {
  fixture: BoardFixture;
  divisionName: string;
  /** Chip renders only on multi-division boards. */
  showDivision: boolean;
  entrantNames: Record<string, string>;
  feedLabels: Record<string, FeedLabelPair>;
  /** Competition-wide fixture id -> title (`cardTitle` output), for a
   *  conflict's `details.otherFixtureId` (C3, 2026-08-13 design amendment).
   *  Board-wide, unlike `entrantNames`' own scope, because the OTHER fixture
   *  a conflict names can sit on a different day than this block. */
  fixtureTitles: Record<string, string>;
  conflicts: BoardConflict[];
  canEdit: boolean;
  /** This block is the current pick (tap-to-assign source). */
  picked: boolean;
  onPick: () => void;
  onTogglePin: () => void;
  /** Optional time caption (agenda/tray contexts). */
  time?: string;
  /** This card's knockout round code ("QF") and full round name, from the
   *  board's one `boardRoundCodes` map; `undefined` keeps the plain
   *  `R{round_no}` chip. REQUIRED as a key (not `?:`) so every mount has to
   *  pass it — a mount that forgot would silently show `R{n}` everywhere. */
  roundCode: BoardRoundCode | undefined;
  /** The card is drawn in a box sized by its real minutes (the grid's `minute-layout`): it fills that box instead of sizing itself,
   *  and what does not fit in a short box (the second line) is cut rather than spilling onto the next match. */
  fill?: boolean;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  // `boardMovable`, not the status alone (review 4 of #857): a `held` card —
  // a start taken back, a walkover recorded in play — is still `scheduled`,
  // and the server refuses every drag and pin on it.
  const movable = canEdit && boardMovable(fixture);
  // Fix round 3 (Important 3): `lookup` was left off, so an unfilled slot's
  // label fell through to cardTitle's own client-safe English default
  // (board/types.ts) regardless of this org's locale — even though `msg`
  // (useMsg(), two lines up) is a real, locale-aware lookup right here.
  // FixtureBlock is the board card in every density (grid/agenda/tray/lanes).
  const title = cardTitle(fixture, entrantNames, feedLabels, msg);
  const sides = cardSides(fixture, entrantNames, feedLabels, msg);
  // Task 3c: a finished match is grey (no division colour, no fade); a live one keeps its colour at full strength and carries
  // the live mark. Only a card that is neither (a held start, a read-only viewer's scheduled card) keeps today's fade.
  const look = cardLook(fixture.status);
  const finished = look === "finished";
  const statusLabel = (s: string) => {
    const key = `schedule.fstatus.${s}` as MessageKey;
    const label = msg(key);
    return label === key ? s.replace("_", " ") : label;
  };
  const conflictLabel = (code: string) => {
    const key = `board.conflict.${code}` as MessageKey;
    const label = msg(key);
    return label === key ? (CONFLICT_LABEL[code] ?? code) : label;
  };
  // Same conflict CODE can appear once per person it touches (a rest warning
  // fires for both D and E) — merge those into one badge with every detail
  // joined in the tooltip, rather than printing the same word twice.
  const conflictGroups = Object.values(
    conflicts.reduce<Record<string, BoardConflict[]>>((acc, c) => {
      (acc[c.code] ??= []).push(c);
      return acc;
    }, {}),
  );
  const blocking = conflicts.some((c) => c.blocking);
  // divisionAccent (62% sat / 48% light) fails WCAG AA (4.5:1) for white
  // chip text on 8 of the 12 division hues — as low as 1.98:1 on the
  // yellow-green stop (measured across the full HUES wheel in division-hue.ts).
  // The chip gets its own darker fill, same hue/saturation, tuned so white
  // text clears 4.5:1 on every stop (worst case, 76°, lands at 5.3:1).
  const chipBg = `hsl(${divisionHue(fixture.division_id)} 62% 28%)`;
  return (
    <div
      data-fixture-id={fixture.id}
      data-look={look}
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/fixture", fixture.id);
        // Where on the card it was grabbed, in px from its top: a drop names the row the CARD's top lands in, not the row under the
        // pointer, so a tall card held by its lower half lands where it is drawn.
        // Only for a card the grid drew: a tray card is a different shape from the box it becomes, so its offset means nothing there.
        if (fill) e.dataTransfer.setData("text/grab-offset", String(Math.max(0, Math.round(e.clientY - e.currentTarget.getBoundingClientRect().top))));
      }}
      className={`group relative ${fill ? "flex h-full min-h-0 flex-col" : "mb-0.5"} rounded border px-1.5 py-1 text-[11px] leading-tight ${
        finished ? "border-slate-300 border-l-slate-300 bg-slate-100 text-slate-600" : "border-slate-200"
      } ${picked ? "ring-2 ring-purple-500" : ""} ${movable ? "cursor-grab" : look === "plain" ? "opacity-80" : ""}`}
      style={
        finished
          ? { borderLeftWidth: 6 }
          : {
              borderLeftWidth: 6,
              borderLeftColor: divisionAccent(fixture.division_id),
              backgroundColor: divisionTint(fixture.division_id),
            }
      }
    >
      {/* Conflict severity is now a badge, not the card's own background —
          the background is the division's, and the two stopped sharing a
          channel. */}
      {conflicts.length > 0 && (
        <span
          aria-hidden
          className={`absolute -top-1.5 -right-1.5 grid h-4 w-4 place-items-center rounded-full ring-2 ring-white ${
            blocking ? "bg-red-600 text-white" : "bg-amber-700 text-white"
          }`}
        >
          <AlertTriangle className="h-2.5 w-2.5" strokeWidth={2.5} />
        </span>
      )}
      <div className={`flex items-center gap-1 ${fill ? "shrink-0" : ""}`}>
        {/* A decided fixture is done — no scheduling handle. It comes back the
            moment the result is undone (status returns to 'scheduled'). */}
        {movable ? (
          <button
            type="button"
            onClick={onPick}
            aria-pressed={picked}
            aria-label={
              roundCode
                ? msg("board.block.pickAriaRole", {
                    title,
                    round: roundCode.label,
                    state: picked ? msg("board.block.statePicked") : msg("board.block.statePick"),
                  })
                : msg("board.block.pickAria", {
                    title,
                    n: fixture.round_no,
                    state: picked ? msg("board.block.statePicked") : msg("board.block.statePick"),
                  })
            }
            className="min-w-0 flex-1 truncate text-left font-medium text-slate-700 hover:text-purple-700"
          >
            {title}
          </button>
        ) : (
          <span
            title={fixture.held ? msg("schedule.error.played") : undefined}
            className="min-w-0 flex-1 truncate text-left font-medium text-slate-600"
          >
            <CardNames fixture={fixture} title={title} sides={sides} finished={finished} />
          </span>
        )}
        {movable && (
          <button
            type="button"
            onClick={onTogglePin}
            aria-label={fixture.schedule_locked ? msg("board.block.unlock") : msg("board.block.pin")}
            title={fixture.schedule_locked ? msg("board.block.lockedTitle") : msg("board.block.pinTitle")}
            className={fixture.schedule_locked ? "text-purple-700" : "text-slate-400 opacity-30 group-hover:opacity-100"}
          >
            {fixture.schedule_locked ? (
              <Lock className="h-3 w-3" strokeWidth={2.5} />
            ) : (
              <Pin className="h-3 w-3" strokeWidth={2.5} />
            )}
          </button>
        )}
      </div>
      <div className={`flex flex-wrap items-center gap-1 text-[10px] ${fill ? "min-h-0 overflow-hidden" : ""} ${finished ? "text-slate-600" : "text-slate-500"}`}>
        {showDivision && (
          <span
            title={divisionName}
            data-division-chip={divisionShortCode(divisionName)}
            className={`rounded px-1 font-semibold text-white ${finished ? "bg-slate-600" : ""}`}
            style={finished ? undefined : { backgroundColor: chipBg }}
          >
            {divisionShortCode(divisionName)}
          </span>
        )}
        {time && <span>{time}</span>}
        <RoundCodeChip
          testId="board-round-code"
          code={roundCode ? roundCode.code : plainRoundCode(fixture)}
          knockout={roundCode !== undefined}
          title={roundCode?.label}
          onGrey={finished}
        />
        {look === "live" ? (
          <LiveMark label={statusLabel(fixture.status)} />
        ) : (
          fixture.status !== "scheduled" && (
            <span className={finished ? "text-slate-600" : "text-sky-600"}>{statusLabel(fixture.status)}</span>
          )
        )}
        {conflictGroups.map((group) => {
          const head = group[0]!;
          const groupBlocking = group.some((c) => c.blocking);
          // Structured `details`, localized + name-resolved (C3, 2026-08-13
          // design amendment) — never the deprecated raw `detail` string,
          // which can carry a UUID. A conflict with no `details` at all
          // (an older cache, or a producer that genuinely set none) drops
          // out of the join rather than crashing or printing nothing useful.
          const detail = group
            .map((c) => (c.details ? formatBoardConflictDetail(c.details, { msg, entrantNames, fixtureTitles, locale }) : undefined))
            .filter(Boolean)
            .join("; ");
          return (
            <span
              key={head.code}
              title={detail || undefined}
              className={`rounded px-1 ${groupBlocking ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}
            >
              {roundOrderText(head.details, { msg, entrantNames, fixtureTitles })?.label ?? conflictLabel(head.code)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
