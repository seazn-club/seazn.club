import type { ReactNode } from "react";
import type { ChaseDemoLabels } from "./chase-demo-labels";
import { BATTERS, BOWLERS, CHASE, ballsLeft, chaseMoment, needText, oversText, requiredRate, type Batter, type ChaseState } from "@/lib/marketing/cricket-chase";

/**
 * The demo's stream tile, drawn in the cricket broadcast design (components/overlay/designs/cricket): the full-width strip
 * with the two batters on the left, the raised score plate in the middle and the bowler with this over's chips on the
 * right; the FOUR / SIX / WICKET banner with the out panel; the end-of-over card; and the three scene cards.
 *
 * It is a marketing-local copy of the design's look, NOT an import of it: `cricket.css` is the overlay routes' stylesheet
 * (core/design-sheets.ts keeps it off every other route), and the design's components read an `OverlayFrame` only the
 * overlay page builds. Its colours and geometry are the design's, written in the `.mkp-cx*` rules of product.css; a test
 * (chase-stream.test.tsx) reads `cricket.css` and holds the shared colours equal, so the two cannot drift apart. Every word
 * on it is the overlay's own dictionary entry, passed in by `chaseDemoLabels`.
 *
 * A presentational function of the chase state: no state, no effect, so it renders in full on the server.
 */
export type StreamState = "soon" | "live" | "recon" | "final";

/**
 * The state the tile actually draws. Final is the Result card, which the real overlay draws only once the match is decided
 * (`sceneFor`: the Stream ended card is the compositor's, and the compositor is dormant; the phone and OBS reach `final`
 * after the result). So an undecided chase has no Final: asking for it draws Live, which is also where undoing the winning
 * ball leaves a viewer who was on Final. The demo's Final button and this tile read the same rule.
 */
export function shownState(state: StreamState, decided: boolean): StreamState {
  return state === "final" && !decided ? "live" : state;
}

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** The tile colours a side gets when its competition names none (`scene-parts.tsx` FALLBACK_TILE): the two scene cards' pair. */
export const TILE = ["#7f1d1d", "#115e59"] as const;
export const FIRST_INNINGS_WICKETS = 3;

export function initials(name: string, max = 2): string {
  const words = name.split(/\s+/).filter(Boolean);
  return (max === 3 ? name.replace(/\s+/g, "").slice(0, 3) : words.map((w) => w[0]).slice(0, max).join("")).toUpperCase();
}

/** "A. Marlow": the initial hides on a narrow frame (a phone), the surname stays. */
function Name({ full }: { full: string }): ReactNode {
  const at = full.indexOf(" ");
  return at < 0 ? (
    full
  ) : (
    <>
      <span className="mkp-cx-in">{full.slice(0, at + 1)}</span>
      {full.slice(at + 1)}
    </>
  );
}

/** A template with each `{var}` drawn bold ("NEED <b>22</b> FROM <b>101</b>"), the design's `filled`. */
function bold(template: string, vars: Record<string, number>): ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, i) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return name !== undefined && name in vars ? <b key={i}>{vars[name]}</b> : part;
  });
}

/** One ball of this over as the design's chip: a dot, a run, FOUR lime, SIX orange, W red, an extra outlined. */
function chip(mark: string): { tone: string; text: string } {
  if (mark === "0") return { tone: "dot", text: "·" };
  if (mark === "4") return { tone: "four", text: "4" };
  if (mark === "6") return { tone: "six", text: "6" };
  if (mark === "W") return { tone: "wicket", text: "W" };
  if (mark === "wd") return { tone: "extra", text: "Wd" };
  return { tone: "run", text: mark };
}

function Chips({ over, testId }: { over: string[]; testId?: string }): ReactNode {
  return (
    <>
      {over.map((m, i) => {
        const c = chip(m);
        return (
          <span key={i} data-testid={testId} data-kind={c.tone} className={`mkp-cx-chip mkp-cx-chip--${c.tone}`}>
            {c.text}
          </span>
        );
      })}
    </>
  );
}

function BatterRow({ b, on }: { b: Batter; on: boolean }): ReactNode {
  return (
    <div data-testid="chase-batter" data-on-strike={on ? "1" : "0"} className={`mkp-cx-row${on ? " mkp-cx-row--on" : ""}`}>
      <span className="mkp-cx-who">
        <i className={`mkp-cx-mk${on ? " mkp-cx-mk--on" : ""}`} aria-hidden="true" />
        <span className="mkp-cx-nm">
          <Name full={BATTERS[b.order]!} />
        </span>
      </span>
      <span className="mkp-cx-sc">
        <b>{b.runs}</b> <em>{`(${b.balls})`}</em>
      </span>
    </div>
  );
}

export function ChaseStream({
  state: asked,
  s,
  l,
  teams,
  ballsPerOver,
  pulse,
  winner,
}: {
  state: StreamState;
  s: ChaseState;
  l: ChaseDemoLabels;
  teams: { batting: string; bowling: string };
  ballsPerOver: number;
  pulse: number;
  winner: string | null;
}): ReactNode {
  const state = shownState(asked, winner !== null);
  const moment = chaseMoment(s, ballsPerOver);
  const overs = oversText(s.balls, ballsPerOver);
  const need = needText(s).runs;
  const rrr = requiredRate(s, ballsPerOver);
  const spell = s.spells[s.bowler]!;
  const bat = initials(teams.batting, 3);
  const bowl = initials(teams.bowling, 3);
  const scoreText = `${s.runs}-${s.wkts}`;
  const first = `${CHASE.target - 1}-${FIRST_INNINGS_WICKETS}`;
  const firstOvers = oversText(CHASE.overs * ballsPerOver, ballsPerOver);
  const bannerKind = moment.ball;
  // "soon" draws the strip as an empty shell, as the design does before the first ball: no crease, no score, no bowler.
  const empty = state === "soon";

  const sep = <i className="mkp-cx-sep">·</i>;
  const note: ReactNode = winner ? (
    fill(l["mc.won"], { team: winner })
  ) : (
    <>
      {bold(l["cx.needFrom"], { runs: need, balls: ballsLeft(s, ballsPerOver) })}
      {rrr !== null ? (
        <>
          {" "}
          {sep} {l["cx.rrr"]} <b>{rrr.toFixed(2)}</b>
        </>
      ) : null}
    </>
  );

  const teamTile = (code: string, i: 0 | 1) => (
    <span className="mkp-cx-tile" style={{ background: TILE[i] }}>
      {code}
    </span>
  );

  return (
    <div className="mkp-vidwrap">
      <div key={`vid-${pulse}`} className={`mkp-vid mkp-vid--cx${pulse ? " mkp-flash" : ""}`} data-testid="chase-stream" data-stream-state={state}>
        <span className="mkp-yt">{l["stream.channel"]}</span>
        <span className="mkp-cx-badge">
          <i className={`mkp-cx-dot${state === "live" ? " mkp-cx-dot--live" : ""}`} />
          <span data-testid="chase-stream-state">{l[`stream.${state}`]}</span>
        </span>

        <div className="mkp-cx" data-testid="chase-cx">
          {state === "soon" ? (
            <div className="mkp-cx-scene" data-testid="chase-scene" data-scene="upcoming">
              <div className="mkp-cx-sn">
                <div className="mkp-cx-teams">
                  <div className="mkp-cx-team">
                    {teamTile(bat, 0)}
                    <span className="mkp-cx-tname">{teams.batting}</span>
                  </div>
                  <span className="mkp-cx-vs">{l["cx.vs"]}</span>
                  <div className="mkp-cx-team">
                    {teamTile(bowl, 1)}
                    <span className="mkp-cx-tname">{teams.bowling}</span>
                  </div>
                </div>
                <div className="mkp-cx-count">
                  <span className="mkp-cx-startsin">{l["cx.startsIn"]}</span>
                  <span className="mkp-cx-digits" aria-hidden="true">
                    <span>02</span>
                    <i>:</i>
                    <span>13</span>
                    <i>:</i>
                    <span>57</span>
                  </span>
                  <span className="mkp-cx-units" aria-hidden="true">
                    <span>{l["cx.hours"]}</span>
                    <span>{l["cx.mins"]}</span>
                    <span>{l["cx.secs"]}</span>
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          {state === "recon" ? (
            <div className="mkp-cx-scene" data-testid="chase-scene" data-scene="reconnecting">
              <div className="mkp-cx-sn">
                <span className="mkp-cx-lamp" aria-hidden="true" />
                <div className="mkp-cx-pair">
                  <span className="mkp-cx-tname mkp-cx-tname--big">{teams.batting}</span>
                  <span className="mkp-cx-vs">{l["cx.vs"]}</span>
                  <span className="mkp-cx-tname mkp-cx-tname--big">{teams.bowling}</span>
                </div>
                <p className="mkp-cx-line">{l["cx.reconnecting"]}</p>
              </div>
            </div>
          ) : null}

          {/* Final is the design's Result card: the RESULT word, the result sentence, both totals with the winner's marked lime
              (`ResultCard` marks the leader; the compositor-only Stream ended card never does). `winner` is set here, since
              `shownState` draws Final only for a decided chase. */}
          {state === "final" && winner !== null ? (
            <div className="mkp-cx-scene" data-testid="chase-scene" data-scene="result">
              <div className="mkp-cx-sn">
                <span className="mkp-cx-ctx" data-testid="chase-result-pill">
                  {l["cx.result"]}
                </span>
                <p className="mkp-cx-head" data-testid="chase-result-headline">
                  {fill(l["mc.won"], { team: winner })}
                </p>
                <div className="mkp-cx-boxes">
                  <div className="mkp-cx-box" data-led={winner === teams.batting ? "true" : "false"}>
                    {teamTile(bat, 0)}
                    <span className="mkp-cx-fig">
                      <b>{scoreText}</b> <span>{`(${overs})`}</span>
                    </span>
                  </div>
                  <div className="mkp-cx-box" data-led={winner === teams.bowling ? "true" : "false"}>
                    {teamTile(bowl, 1)}
                    <span className="mkp-cx-fig">
                      <b>{first}</b> <span>{`(${firstOvers})`}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* A simplification: the demo draws the banner, the out panel and the over card in Live only. The real design also
              fires them over the Starting soon and Reconnecting scenes' cards. */}
          {state === "live" && bannerKind ? (
            <div className={`mkp-cx-event mkp-cx-event--${bannerKind}`} data-testid="chase-moment" data-moment={bannerKind} aria-live="polite">
              <span className="mkp-cx-band" />
              <b className="mkp-cx-word">{l[bannerKind === "out" ? "moment.wicket" : bannerKind === "six" ? "moment.six" : "moment.four"]}</b>
            </div>
          ) : null}
          {state === "live" && bannerKind === "out" && s.lastOut ? (
            <div className="mkp-cx-out" data-testid="chase-out">
              <p className="mkp-cx-out-l1">
                <span className="mkp-cx-out-nm">
                  <Name full={BATTERS[s.lastOut.order]!} />
                </span>
                <span>{`${s.lastOut.runs} (${s.lastOut.balls})`}</span>
              </p>
              <p className="mkp-cx-out-l2">
                <span className="mkp-cx-out-how">{fill(l["cx.dismissal"], { how: l["cx.howBowled"], bowler: BOWLERS[s.bowler]!.toUpperCase() })}</span>
                <span className="mkp-cx-out-tag">{l["moment.out"]}</span>
              </p>
            </div>
          ) : null}
          {state === "live" && moment.endOfOver ? (
            <div className={`mkp-cx-card${bannerKind ? " mkp-cx-card--up" : ""}`} data-testid="chase-over-card" data-over={moment.endOfOver.over}>
              <div className="mkp-cx-ch">
                <div className="mkp-cx-hd">
                  <small className="mkp-cx-kick">{l["cx.endOfOver"]}</small>
                  <h4 className="mkp-cx-card-h">{fill(l["cx.over"], { over: moment.endOfOver.over })}</h4>
                </div>
                <div className="mkp-cx-runsb">
                  <b data-testid="chase-over-runs">{moment.endOfOver.runs}</b>
                  <span>{l[moment.endOfOver.runs === 1 ? "cx.runs.one" : "cx.runs.other"]}</span>
                </div>
              </div>
              <div className="mkp-cx-ochips">
                <Chips over={s.over} />
              </div>
            </div>
          ) : null}

          <div className="mkp-cx-strip" data-testid="chase-strip">
            <div className="mkp-cx-inner">
              <div className="mkp-cx-bat" data-testid="chase-batters">
                {empty ? null : s.crease.map((b, i) => <BatterRow key={b.order} b={b} on={i === 0} />)}
              </div>
              <div className="mkp-cx-plate" data-testid="chase-plate">
                {empty ? null : (
                  <>
                    <div className="mkp-cx-total">
                      <span className="mkp-cx-tm">{bat}</span>
                      <span className="mkp-cx-score" data-testid="chase-stream-score">
                        {scoreText}
                      </span>
                      <span className="mkp-cx-overs">
                        <span data-testid="chase-stream-overs">{overs}</span> <small>{l["cx.ov"]}</small>
                      </span>
                    </div>
                    <div className="mkp-cx-note" data-testid="chase-stream-need">
                      <span>{note}</span>
                    </div>
                  </>
                )}
              </div>
              <div className="mkp-cx-bowl" data-testid="chase-bowler">
                {empty ? null : (
                  <>
                    <div className="mkp-cx-row">
                      <span className="mkp-cx-nm">
                        <Name full={BOWLERS[s.bowler]!} />
                      </span>
                      <span className="mkp-cx-sc">
                        <b data-testid="chase-figures">{`${spell.wkts}-${spell.runs} (${oversText(spell.balls, ballsPerOver)})`}</b>
                      </span>
                    </div>
                    <div className="mkp-cx-dots" data-testid="chase-chips">
                      <span className="mkp-cx-dots-run">
                        <Chips over={s.over} testId="chase-chip" />
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
