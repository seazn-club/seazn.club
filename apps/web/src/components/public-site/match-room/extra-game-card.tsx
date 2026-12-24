// A drawn online knockout goes on with an extra game (spec docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md):
// what the players read between two games, the line above the extra game's board, and the list of the games once the match is decided.
// Built to the owner-approved mockup (2026-12-22) in the room's own theme. Which state shows is room-screen.ts's; the words are the
// dictionary's `externalPlay.extra.*`: they say who wins the MATCH, never who goes to the next round.
import type { PressRefusal } from "./room-screen";
import type { RoomSnapshot } from "./room-snapshot";
import { compactClock, firstName, type RoomT } from "./room-copy";
import { formatCountdown } from "./room-time";
import { SeatWaitNote } from "./seat-wait-note";

export type ExtraGame = NonNullable<RoomSnapshot["extra"]>;

// 48px, across the card: on a phone it is the one thing to find, and the first thing on the page.
const READY_BUTTON =
  "flex min-h-12 w-full cursor-pointer items-center justify-center rounded-xl border-0 bg-[#7c3aed] px-4 text-base font-semibold text-white";
const RELOAD_BUTTON =
  "flex min-h-11 w-full cursor-pointer items-center justify-center rounded-[10px] border-0 bg-[#713f12] px-4 text-[15px] font-semibold text-white";
const BODY = "m-0 text-sm leading-[1.45] text-[#4a3a6b]";

/** Stands where the time goes while a sentence is translated, so the time can be drawn apart whatever the language's word order.
 *  A private-use character: no dictionary word holds it. */
const TIME_SLOT = "\uE000";

/** A sentence with the time left in it. Nothing before the page has a clock of its own (a server render promises no time). */
function TimedSentence({ of, vars, leftMs, t }: { of: "externalPlay.extra.pressWithin" | "externalPlay.extra.waitingLead"; vars?: { name: string }; leftMs: number | null; t: RoomT }) {
  if (leftMs === null) return null;
  const [before = "", after = ""] = t(of, { ...vars, time: TIME_SLOT }).split(TIME_SLOT);
  return (
    <p className={BODY}>
      {before}
      <strong data-testid="room-extra-countdown" className="font-semibold tabular-nums text-[#7c3aed]">
        {formatCountdown(leftMs)}
      </strong>
      {after}
    </p>
  );
}

function ReadyRow({ testId, name, ready, t }: { testId: string; name: string; ready: boolean; t: RoomT }) {
  return (
    <li data-testid={testId} data-ready={ready ? "true" : "false"} className="flex min-w-0 items-center justify-between gap-3 border-t border-[#e7e3f3] py-2 first:border-t-0">
      <span className="min-w-0 break-words text-sm">{name}</span>
      <span className={`flex shrink-0 items-center gap-1.5 text-[13px] font-semibold ${ready ? "text-[#15803d]" : "text-[#6b5b8a]"}`}>
        {ready ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M20 6L9 17l-5-5" />
          </svg>
        ) : (
          <span aria-hidden className="h-2 w-2 rounded-full bg-[#c9bdf0]" />
        )}
        {t(ready ? "externalPlay.extra.isReady" : "externalPlay.extra.notReady")}
      </span>
    </li>
  );
}

/** Why the press was not taken, and what cures it. The button above it stays. */
function Refusal({ reason, onReload, t }: { reason: PressRefusal; onReload: () => void; t: RoomT }) {
  const title =
    reason === "cameraBlocked"
      ? t("externalPlay.room.state.cameraBlocked.title")
      : reason === "videoDown"
        ? t("externalPlay.room.state.videoDown.title")
        : reason === "other"
          ? t("externalPlay.room.notice.failed")
          : null;
  const body =
    reason === "cameraBlocked"
      ? t("externalPlay.room.state.cameraBlocked.body")
      : reason === "videoDown"
        ? t("externalPlay.room.state.videoDown.body")
        : reason === "camera"
          ? t("externalPlay.room.state.cameraRequired.body")
          : null;
  return (
    <div
      data-testid="room-extra-refusal"
      data-reason={reason}
      role="alert"
      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-[#f5d27a] bg-[#fef3c7] p-3 text-[13px] leading-[1.45] text-[#713f12]"
    >
      {title !== null ? <span className="text-sm font-semibold leading-[1.35]">{title}</span> : null}
      {body !== null ? <span>{body}</span> : null}
      {reason === "cameraBlocked" ? (
        <button type="button" data-testid="room-extra-reload" className={RELOAD_BUTTON} onClick={onReload}>
          {t("externalPlay.room.state.cameraBlocked.reload")}
        </button>
      ) : null}
    </div>
  );
}

/** Between two games: the time to press "I'm ready", and then the wait for the other player. */
export function ExtraGameCard({
  extra,
  you,
  opponent,
  leftMs,
  pressed,
  refusal,
  checking,
  failed,
  seatWaitS,
  onReady,
  onReload,
  className = "",
  t,
}: {
  extra: ExtraGame;
  you: string;
  opponent: string;
  /** Until `extra.readyBy` on the server's clock; null before the page has read a clock. */
  leftMs: number | null;
  /** The player pressed on this page: past the limit the server can still be checking that press. */
  pressed: boolean;
  refusal: PressRefusal | null;
  /** The press is out and the camera is being looked at. */
  checking: boolean;
  /** The press brought no answer; it goes out again by itself. */
  failed: boolean;
  /** Whole seconds left of the seat door's 429 wait, or null: the page's own pause before it repeats the press. */
  seatWaitS: number | null;
  onReady: () => void;
  onReload: () => void;
  className?: string;
  t: RoomT;
}) {
  const name = firstName(opponent);
  const timeUp = leftMs !== null && leftMs <= 0;
  // Nothing shuts the button, neither the camera nor a wait: a tap counts from the moment it reaches the server, and the server says why
  // it was not enough, below it. A second tap while the first is out adds nothing (use-room `ready`).
  const button = !extra.youReady && (!timeUp || pressed);
  const waitS = pressed ? seatWaitS : null;
  const title = extra.youReady
    ? t("externalPlay.extra.waiting", { name })
    : t(extra.gameNo > 2 ? "externalPlay.extra.titleAgain" : "externalPlay.extra.title");
  return (
    <section
      data-testid="room-extra-card"
      data-ready={extra.youReady ? "true" : "false"}
      className={`flex min-w-0 flex-col gap-3 rounded-[14px] border border-[#c9bdf0] bg-white p-4 text-[#2e1065] ${className}`}
    >
      {/* Spoken when it changes: the player has pressed, and is waiting now. */}
      <div role="status">
        <h1 className="m-0 text-[19px] font-semibold leading-snug [overflow-wrap:anywhere]">{title}</h1>
      </div>
      {extra.youReady ? null : (
        <>
          <p className={BODY}>{t("externalPlay.extra.lead")}</p>
          <p className="m-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl bg-[#f3effc] px-3 py-2 text-sm font-semibold">
            <span className="tabular-nums">{t("externalPlay.extra.clock", { clock: compactClock(extra.clock.limitSeconds, extra.clock.incrementSeconds) })}</span>
            <span>{t(extra.yourColour === "white" ? "externalPlay.extra.white" : "externalPlay.extra.black")}</span>
          </p>
        </>
      )}
      {button ? (
        <div className={`flex min-w-0 flex-col ${waitS !== null ? "gap-3" : ""}`}>
          <button type="button" data-testid="room-extra-ready" className={READY_BUTTON} onClick={onReady}>
            {t("externalPlay.extra.ready")}
          </button>
          <SeatWaitNote remainingS={waitS} t={t} />
        </div>
      ) : null}
      {refusal !== null ? (
        <Refusal reason={refusal} onReload={onReload} t={t} />
      ) : failed && waitS === null ? (
        <Refusal reason="other" onReload={onReload} t={t} />
      ) : checking ? (
        <p role="status" data-testid="room-extra-checking" className={BODY}>
          {t("externalPlay.room.checkin.cameraStarting")}
        </p>
      ) : null}
      {extra.youReady || extra.opponentReady ? (
        <ul className="m-0 flex list-none flex-col p-0">
          <ReadyRow testId="room-extra-you" name={t("externalPlay.extra.you", { name: firstName(you) })} ready={extra.youReady} t={t} />
          <ReadyRow testId="room-extra-opponent" name={name} ready={extra.opponentReady} t={t} />
        </ul>
      ) : null}
      {timeUp ? (
        <p role="status" data-testid="room-extra-time-up" className="m-0 text-sm font-semibold leading-[1.45]">
          {t("externalPlay.extra.timeUp")}
        </p>
      ) : extra.youReady ? (
        <TimedSentence of="externalPlay.extra.waitingLead" vars={{ name }} leftMs={leftMs} t={t} />
      ) : (
        <TimedSentence of="externalPlay.extra.pressWithin" leftMs={leftMs} t={t} />
      )}
    </section>
  );
}

/** Above the extra game's board: which one it is, and that it can decide the match. */
export function ExtraGamePlaying({ extra, className = "", t }: { extra: ExtraGame; className?: string; t: RoomT }) {
  return (
    <p
      data-testid="room-extra-playing"
      className={`m-0 flex min-w-0 flex-col gap-0.5 rounded-xl bg-[#f3effc] px-3 py-2 text-[13px] leading-[1.45] text-[#4a3a6b] md:flex-row md:flex-wrap md:items-baseline md:gap-x-3 md:px-4 ${className}`}
    >
      <strong className="text-[15px] font-semibold text-[#2e1065]">{t("externalPlay.extra.playing", { n: extra.gameNo - 1, total: extra.of })}</strong>
      <span>{t(extra.gameNo > 2 ? "externalPlay.extra.playingLeadAgain" : "externalPlay.extra.playingLead")}</span>
    </p>
  );
}

const OUTCOME = {
  won: "externalPlay.extra.youWon",
  lost: "externalPlay.extra.youLost",
  draw: "externalPlay.room.over.draw",
  stopped: "externalPlay.room.over.noResult",
} as const satisfies Record<ExtraGame["games"][number]["outcome"], string>;

/** The match's finished games, in the order they were played. */
export function ExtraGameList({ games, t }: { games: ExtraGame["games"]; t: RoomT }) {
  if (games.length === 0) return null;
  return (
    <ol data-testid="room-extra-games" className="m-0 flex list-none flex-col rounded-xl border border-[#e7e3f3] bg-white px-4 py-1 text-[#2e1065]">
      {games.map((g) => (
        <li key={g.no} data-outcome={g.outcome} className="flex min-w-0 items-center justify-between gap-3 border-t border-[#e7e3f3] py-2.5 first:border-t-0">
          <span className="flex min-w-0 flex-col">
            <span className="text-sm">{g.no === 1 ? t("externalPlay.extra.mainGame", { n: 1 }) : t("externalPlay.extra.gameN", { n: g.no - 1 })}</span>
            <small className="text-xs tabular-nums text-[#6b5b8a]">{g.clock}</small>
          </span>
          <span className="shrink-0 text-sm font-semibold">{t(OUTCOME[g.outcome])}</span>
        </li>
      ))}
    </ol>
  );
}
