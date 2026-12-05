// Groups 1-2 G4b — the clock-and-goal SHOOT-OUT TRACKER (football's penalty kicks, hockey's shoot-out attempts, ice hockey's
// game-winning shots; mock v2 option A): one row per side under the bug — its label, a dot per kick in the order they were taken (lime a
// goal, red a miss, an empty ring for a kick still to come up to the declared `attempts`), the tally — and a footer saying whose
// turn it is. Sudden death appends pairs beyond `attempts` and marks the title.
//
// A STATE, NOT A CARD: it is drawn from the latest read's `shootout` (fold-sourced) and simply follows it, so a fold that falls
// back leaves no tracker rather than a stale one. The kicks are the ENGINE's — `shootout.kicks` is already void-resolved by the
// wire (a retaken attempt, `void: true`, is not in it, G2), so a dot is drawn per entry and none is skipped or invented here.
//
// NEVER A PERSON ID: the footer names the last taker (and keeper) from `shootout.kicks[].taker|keeper` — consent-resolved
// `{name, masked}` — and reads nothing from `summary.detail`, so the tracker holds even if the R38 strip regressed.
import type { ReactNode } from "react";
import type { OverlayShootout, OverlayShootoutKick } from "@/components/public-site/live-score-data";
import { drawnName, sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

const SIDE_OF = ["home", "away"] as const;

/** The tracker's facts for one frame, resolved (exported for the tests, which read them without parsing markup). */
export interface TrackerRow {
  side: "home" | "away";
  label: string;
  /** One entry per dot, in order: `true` scored, `false` missed, `null` still to come (up to `attempts`). */
  dots: (boolean | null)[];
  /** How many of the dots lie past the declared `attempts` (sudden death). */
  suddenDeathFrom: number | null;
  tally: number;
  taken: number;
}

export function trackerRowsOf(frame: OverlayFrame, so: OverlayShootout): TrackerRow[] {
  return SIDE_OF.map((side, i) => {
    const mine = so.kicks.filter((k) => k.side === side);
    const dots: (boolean | null)[] = mine.map((k) => k.scored);
    while (dots.length < so.attempts) dots.push(null);
    return {
      side,
      label: frame.model.sides[i]!.short,
      dots,
      suddenDeathFrom: mine.length > so.attempts ? so.attempts : null,
      tally: mine.filter((k) => k.scored).length,
      taken: mine.length,
    };
  });
}

/** The footer's last-attempt line: the taker, and the keeper where the engine named one (the period sports record both). */
function lastAttemptOf(so: OverlayShootout): OverlayShootoutKick | null {
  return so.kicks.length === 0 ? null : so.kicks[so.kicks.length - 1]!;
}

const titleKey = (sportKey: string): "overlay.shootout.title.football" | "overlay.shootout.title.hockey" | "overlay.shootout.title.icehockey" | null =>
  sportKey === "football" ? "overlay.shootout.title.football" : sportKey === "hockey" ? "overlay.shootout.title.hockey" : sportKey === "icehockey" ? "overlay.shootout.title.icehockey" : null;

export function ClockGoalTracker({ frame }: { frame: OverlayFrame }): ReactNode {
  const so = frame.live.shootout;
  if (so == null || so.kicks.length === 0) return null;
  const key = titleKey(frame.sportKey);
  if (key === null) return null;
  const { msg, model } = frame;
  const rows = trackerRowsOf(frame, so);
  const sudden = rows.some((r) => r.suddenDeathFrom !== null);
  const nextIndex = so.next === "home" ? 0 : so.next === "away" ? 1 : null;
  const last = lastAttemptOf(so);
  // The names are capitalised HERE, one by one: the foot's sheet upper-cases "NEXT: ..." but not this line, so the connector keeps its case.
  const taker = last?.taker === undefined ? "" : drawnName(last.taker).toUpperCase();
  const keeper = last?.keeper === undefined ? "" : drawnName(last.keeper).toUpperCase();
  const kickKey = frame.sportKey === "football" ? "overlay.shootout.kickN" : "overlay.shootout.attemptN";
  return (
    <div data-testid="ovl-tracker" data-sudden={sudden ? "true" : "false"} className="cg-tk">
      <div className="cg-tk-title">
        <span data-testid="ovl-tracker-title">{msg(key, { n: so.attempts })}</span>
        {sudden ? (
          <b data-testid="ovl-tracker-sd" className="cg-tk-sd">
            {msg("overlay.shootout.suddenDeath")}
          </b>
        ) : null}
      </div>
      {rows.map((r) => (
        <div key={r.side} data-testid={`ovl-tracker-row-${r.side}`} className="cg-tk-row">
          <span className="cg-tk-label">{r.label}</span>
          <span className="cg-tk-dots">
            {r.dots.map((d, n) => (
              <i
                key={n}
                data-testid="ovl-tracker-dot"
                data-dot={d === null ? "todo" : d ? "scored" : "missed"}
                className={`cg-tk-dot cg-tk-dot--${d === null ? "todo" : d ? "scored" : "missed"}${r.suddenDeathFrom !== null && n >= r.suddenDeathFrom ? " cg-tk-dot--sd" : ""}`}
              />
            ))}
          </span>
          <b data-testid={`ovl-tracker-tally-${r.side}`} className="cg-tk-tally">
            {r.tally}
          </b>
          <span data-testid={`ovl-tracker-kick-${r.side}`} className="cg-tk-kick">
            {msg(kickKey, { n: r.taken })}
          </span>
        </div>
      ))}
      <div className="cg-tk-foot">
        {nextIndex !== null ? (
          <span data-testid="ovl-tracker-next" className="cg-tk-next">
            {msg("overlay.shootout.next", { side: sideName(model.sides[nextIndex]!) })}
          </span>
        ) : null}
        {taker !== "" ? (
          <span data-testid="ovl-tracker-last" className="cg-tk-last">
            {taker}
            {keeper !== "" ? ` ${msg("overlay.vs")} ${keeper}` : ""}
          </span>
        ) : null}
      </div>
    </div>
  );
}
