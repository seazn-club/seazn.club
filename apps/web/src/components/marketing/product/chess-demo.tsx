"use client";

import { useReducer, useState } from "react";
import type { ChessDemoLabels } from "./chess-demo-labels";
import { CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import {
  DEMO_METHODS,
  extend,
  openingOnline,
  openingOtb,
  record,
  setMethod,
  shown,
  takeBack,
  type Online,
  type Otb,
  type Result,
} from "@/lib/marketing/chess-demo-model";
import type { ChessRules } from "@/lib/marketing/chess-rules";

/**
 * The working demo on the chess sport page: the two halves of the page in one box. "Online Chess" is the Match Day round
 * panel's check-in extension (a board waiting on its players gets five more minutes, three times at most); "Over the
 * board" is the result pad (tap the winner or a draw, say how it ended, Take back). Each mode keeps its own state, so
 * switching away and back finds it as it was left. The models are lib/marketing/chess-demo-model.ts; this file only draws
 * them.
 *
 * Rendered on the server at the opening state of Online Chess, so the page reads complete before, or without, script. No
 * timers, no network, no link and no form: the hero's own two buttons are the page's only calls to action.
 *
 * `rules` are the engine's points and method ids, read on the server (chess-rules.ts) and passed in as plain data, so the
 * engine stays out of the browser. They are the engine's HALF-POINTS (a win is 2, a draw 1): the pad prints them halved.
 */

type Mode = "online" | "otb";
const MODES: readonly Mode[] = ["online", "otb"];
const SIDES = ["white", "black"] as const;
const RESULTS: readonly Result[] = ["white", "draw", "black"];
/** The pad's board in this demo: one, so its number is not a model value. */
const PAD_BOARD = 1;

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
/** Minutes after midnight as a 24-hour clock face. */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The engine's half-points as a chess score reads: 2 is 1, 1 is ½, 0 is 0, and 3 would be 1½. */
export function halfPoints(p: number): string {
  const whole = Math.floor(p / 2);
  if (p % 2 !== 1) return String(whole);
  return whole > 0 ? `${whole}½` : "½";
}

const onlineReducer = (s: Online, boardId: number): Online => extend(s, boardId);
type OtbAct = { type: "record"; result: Result } | { type: "method"; method: string } | { type: "back" };
const otbReducer = (s: Otb, a: OtbAct): Otb => (a.type === "record" ? record(s, a.result) : a.type === "method" ? setMethod(s, a.method) : takeBack(s));

export function ChessDemo({
  labels: l,
  rules,
  players,
}: {
  labels: ChessDemoLabels;
  rules: ChessRules;
  players: { white: string; black: string };
}) {
  const [mode, setMode] = useState<Mode>("online");
  const [online, pressExtend] = useReducer(onlineReducer, null, openingOnline);
  const [otb, act] = useReducer(otbReducer, null, openingOtb);

  return (
    <div className="mkp-chess" data-testid="chess-demo" data-mode={mode}>
      <div className="mkp-chess-modes" role="group" aria-label={l.modes}>
        {MODES.map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} data-testid={`chess-mode-${m}`} onClick={() => setMode(m)}>
            {m === "online" ? l.modeOnline : l.modeOtb}
          </button>
        ))}
      </div>

      {mode === "online" ? (
        <section className="mkp-chess-panel" aria-label={l.modeOnline} data-testid="chess-panel-online">
          <p className="mkp-chess-round">{l.round}</p>
          <ul className="mkp-chess-boards">
            {online.boards.map((b) => (
              <li key={b.id} className="mkp-chess-board" data-state={b.state} data-testid={`chess-board-${b.id}`}>
                <div className="mkp-chess-bh">
                  <b>{fill(l.board, { n: b.id })}</b>
                  <span className="mkp-chess-state">{b.state === "waiting" ? l.waiting : l.play}</span>
                </div>
                {b.state === "waiting" ? (
                  <>
                    <p className="mkp-chess-closes" data-testid={`chess-closes-${b.id}`}>
                      {fill(l.closes, { time: clock(b.closesAt) })}
                    </p>
                    <span className="mkp-chess-chip" data-testid={`chess-camera-${b.id}`}>
                      {l.camera}
                    </span>
                    {b.left > 0 ? (
                      <button type="button" className="mkp-chess-extend" data-testid={`chess-extend-${b.id}`} onClick={() => pressExtend(b.id)}>
                        {fill(l.extend, { minutes: CHECKIN_EXTEND_STEP_MINUTES, left: b.left })}
                      </button>
                    ) : (
                      <span className="mkp-chess-none" data-testid={`chess-extend-none-${b.id}`}>
                        {l.extendNone}
                      </span>
                    )}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mkp-chess-answer" data-testid="chess-answer" aria-live="polite">
            {online.answer ? fill(l.answer, { minutes: online.answer.minutes, board: online.answer.boardId }) : null}
          </p>
        </section>
      ) : (
        <OtbPanel l={l} rules={rules} players={players} otb={otb} act={act} />
      )}
    </div>
  );
}

function OtbPanel({
  l,
  rules,
  players,
  otb,
  act,
}: {
  l: ChessDemoLabels;
  rules: ChessRules;
  players: { white: string; black: string };
  otb: Otb;
  act: (a: OtbAct) => void;
}) {
  const points = shown(otb.result, rules.points);
  const resultLabel: Record<Result, string> = { white: l.resultWhite, draw: l.resultDraw, black: l.resultBlack };
  // Only the endings that fit the result on the pad: a win's two, or a draw's one. Never a draw ending after a win.
  const endings = otb.result === null ? [] : otb.result === "draw" ? DEMO_METHODS.draw : DEMO_METHODS.win;
  const ending = endings.find((id) => id === otb.method);
  const status = otb.result === null ? l.hint : ending ? `${resultLabel[otb.result]} · ${l[`method.${ending}` as const]}` : resultLabel[otb.result];

  return (
    <section className="mkp-chess-panel mkp-chess-otb" aria-label={l.modeOtb} data-testid="chess-panel-otb">
      <div className="mkp-pad">
        <div className="mkp-bug">
          <div className="mkp-bug-t">{fill(l.board, { n: PAD_BOARD })}</div>
          <div className="mkp-bug-m">
            {SIDES.map((side) => (
              <div key={side} data-testid={`chess-side-${side}`}>
                <small>
                  <i className={`mkp-chess-dot mkp-chess-dot-${side}`} aria-hidden="true" />
                  {side === "white" ? l.white : l.black}
                </small>
                <span className="mkp-chess-name">{players[side]}</span>
                <b data-testid={`chess-score-${side}`}>{points ? halfPoints(points[side]) : "–"}</b>
              </div>
            ))}
          </div>
          <div className="mkp-bug-b" data-testid="chess-status" aria-live="polite">
            {status}
          </div>
        </div>

        <div className="mkp-keys mkp-chess-keys">
          {RESULTS.map((r) => (
            <button
              key={r}
              type="button"
              className="mkp-key"
              aria-pressed={otb.result === r}
              data-testid={`chess-result-${r}`}
              onClick={() => act({ type: "record", result: r })}
            >
              {resultLabel[r]}
            </button>
          ))}
        </div>

        {otb.result !== null ? (
          <div className="mkp-chess-how" role="group" aria-label={l.howEnded} data-testid="chess-how">
            <span>{l.howEnded}</span>
            <div>
              {endings.map((id) => (
                <button key={id} type="button" aria-pressed={otb.method === id} data-testid={`chess-method-${id}`} onClick={() => act({ type: "method", method: id })}>
                  {l[`method.${id}` as const]}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mkp-chess-foot">
          <button type="button" data-testid="chess-undo" disabled={otb.result === null} onClick={() => act({ type: "back" })}>
            {l.undo}
          </button>
        </div>
      </div>
    </section>
  );
}
