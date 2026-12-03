// Groups 1-2 G4b — the clock-and-goal TIMERS (hockey's suspension countdowns, ice hockey's power play), stacked under the bug.
//
// A STATE, NOT A MOMENT: each timer re-derives from the latest read, so a suspension ended early (`<key>.suspension.end`) leaves
// the stack and one whose end is voided returns — the engine's `detail.suspensions` is the list, not a queue this file keeps.
//
// THE PAD'S OWN RULE (`components/v2/scorepad/v3/skins/period-shared.ts` `boxOf`): the time left is `expiresAt.elapsed` less the LATER of
// the core's ticking reading and the fold's own stamp (`laterAsOf`, `@/lib/period-clock`) — never the reading alone, which a paused or
// stale clock leaves behind a stamp another device pushed. A suspension that expires in a DIFFERENT period than the clock stands in
// gets no countdown (minutes across a whistle are the kernel's arithmetic, not a display's): its class word is shown instead. A
// permanent class is OFF FOR THE MATCH, no timer. A countdown that reached 0 is hidden. NO CLOCK READING → no timers at all: a
// remaining time measured against nothing is invented, and the fold's stamp alone is the stale number `laterAsOf` exists to beat.
//
// Football draws no timers (R35, the sin bin is not drawn this round). Ice hockey draws the POWER PLAY: the strength as the engine
// states it (`detail.strength`, `5v4`) read as `{a} v {b}` and the earliest team-short expiry counting beside it.
import type { ReactNode } from "react";
import { laterAsOf } from "@/lib/period-clock";
import { disciplineLabel } from "@/lib/public-site";
import type { OverlayFrame } from "../types";

export interface TimerEntry {
  id: string;
  kind: "suspension" | "powerPlay";
  side: 0 | 1;
  /** The kernel's class (`green`, `yellow`, `minor`…); the chip's colour. Null for a power play. */
  classKey: string | null;
  permanent: boolean;
  /** Whole seconds left, or null where there is no countdown to show (another period, or none stamped). */
  remaining: number | null;
  /** Power play: the strength `[home, away]` as the engine states it. */
  strength?: [number, number];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const asStamp = (v: unknown): { period: string; elapsed: number } | undefined =>
  isRecord(v) && typeof v.period === "string" && typeof v.elapsed === "number" ? { period: v.period, elapsed: v.elapsed } : undefined;

/** The timers of one frame. Pure — a function of the frame and nothing else. */
export function timersOf(frame: OverlayFrame): TimerEntry[] {
  const { sportKey, live } = frame;
  if (sportKey !== "hockey" && sportKey !== "icehockey") return [];
  const reading = frame.clock.reading;
  if (reading === null) return [];
  const detail = isRecord(live.summary?.detail) ? (live.summary!.detail as Record<string, unknown>) : null;
  const list = detail?.suspensions;
  if (!Array.isArray(list)) return [];
  const asOf = laterAsOf({ period: reading.period, elapsed: reading.elapsed }, live.clockAsOf ?? undefined);
  const entries: TimerEntry[] = [];
  const teamShortIds = new Set<string>();
  list.forEach((s, index) => {
    if (!isRecord(s) || typeof s.classKey !== "string") return;
    if (s.side !== "home" && s.side !== "away") return;
    const permanent = s.permanent === true;
    const expires = asStamp(s.expiresAt);
    const remaining =
      permanent || expires === undefined || asOf === undefined || expires.period !== asOf.period ? null : Math.max(0, Math.floor(expires.elapsed - asOf.elapsed));
    const id = `s${index}`;
    if (s.teamShort === true) teamShortIds.add(id);
    entries.push({ id, kind: "suspension", side: s.side === "home" ? 0 : 1, classKey: s.classKey, permanent, remaining });
  });
  // A suspension that has run out reads 0 and is gone from the stack (the lazy sweep has not removed it from the list yet).
  const live0 = entries.filter((e) => e.remaining !== 0);
  if (sportKey === "hockey") return live0;
  // Ice hockey: the POWER PLAY, then any permanent (rest-of-match) class on its own.
  const out: TimerEntry[] = [];
  const m = typeof detail?.strength === "string" ? /^(\d+)v(\d+)$/.exec(detail.strength) : null;
  if (m !== null) {
    const [a, b] = [Number(m[1]), Number(m[2])] as const;
    // The strength is the summary's as of the LAST EVENT: a power play whose every short-handed suspension has run out (or been
    // ended) by the reading is over, whatever the stale `5v4` says — so it needs one still on (counting, in another period, or permanent).
    if (a !== b && live0.some((e) => teamShortIds.has(e.id))) {
      const shortSide: 0 | 1 = a < b ? 0 : 1;
      const counting = live0.filter((e) => teamShortIds.has(e.id) && !e.permanent && e.remaining !== null).map((e) => e.remaining!);
      out.push({ id: "pp", kind: "powerPlay", side: shortSide === 0 ? 1 : 0, classKey: null, permanent: false, remaining: counting.length > 0 ? Math.min(...counting) : null, strength: [a, b] });
    }
  }
  for (const e of live0) if (e.permanent) out.push({ id: e.id, kind: "suspension", side: e.side, classKey: e.classKey, permanent: true, remaining: null });
  return out;
}

/** `M:SS` of a countdown (`OUT FOR 1:54`). */
export const clockOfSeconds = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function ClockGoalTimers({ frame }: { frame: OverlayFrame }): ReactNode {
  const timers = timersOf(frame);
  if (timers.length === 0) return null;
  const { msg, model } = frame;
  return (
    <div data-testid="ovl-timers" className="cg-tm">
      {timers.map((t) => (
        <div key={t.id} data-testid="ovl-timer" data-kind={t.kind} data-class={t.classKey ?? ""} className={`cg-tm-pill cg-tm-pill--${t.kind === "powerPlay" ? "pp" : (t.classKey ?? "other")}`}>
          <span className="cg-tm-side">{model.sides[t.side].short}</span>
          {t.kind === "powerPlay" && t.strength !== undefined ? (
            <>
              <b data-testid="ovl-timer-label" className="cg-tm-label">
                {msg("overlay.timer.powerPlay")}
              </b>
              <span data-testid="ovl-timer-strength" className="cg-tm-strength">
                {msg("overlay.timer.strength", { a: t.strength[0], b: t.strength[1] })}
              </span>
            </>
          ) : (
            <b data-testid="ovl-timer-label" className="cg-tm-label">
              {t.permanent
                ? msg("overlay.timer.offForMatch")
                : t.remaining === null
                  ? disciplineLabel(t.classKey ?? "", (key) => msg(key))
                  : msg("overlay.timer.outFor", { time: clockOfSeconds(t.remaining) })}
            </b>
          )}
          {t.kind === "powerPlay" && t.remaining !== null ? (
            <span data-testid="ovl-timer-time" className="cg-tm-time">
              {clockOfSeconds(t.remaining)}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
