"use client";

import { useEffect, useId, useReducer, useRef, type CSSProperties } from "react";
import type { ChessDemoLabels } from "./chess-demo-labels";
import { CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import {
  BOARD,
  SIDES,
  STEPS,
  bothIn,
  canExtend,
  canNext,
  cells,
  lastMover,
  moveNumber,
  movePairs,
  moveText,
  openingDemo,
  piecesOf,
  reduce,
  resultShown,
  standings,
  type Action,
  type Demo,
  type DemoPlayers,
  type Side,
} from "@/lib/marketing/chess-demo-model";
import type { DemoGame } from "@/lib/marketing/chess-demo-game";
import type { ChessRules } from "@/lib/marketing/chess-rules";

/**
 * The working demo on the chess sport page: one board's journey in Online Chess, in four beats behind a stepper. Check-in
 * (the Match Day round panel's +5 min, three at most), the game played on Seazn's board (the Opera Game, stepped through
 * with Back and Forward), the same moves checked on Lichess, and the result dropping into the standings with nobody typing
 * it. The model is lib/marketing/chess-demo-model.ts (a pure reducer); this file only draws it.
 *
 * The whole thing is an illustration: no timers, no network, no form. The only link is the one under the card, to the
 * over-the-board section of the same page. Rendered on the server at the opening state, so the page reads complete before,
 * or without, script.
 *
 * `rules` are the engine's points, read on the server (chess-rules.ts) and passed in as plain data, so the engine stays
 * out of the browser. They are the engine's HALF-POINTS (a win is 2, a draw 1): the table prints them halved. `game` is the
 * Opera Game with its positions already computed on the server (chess-demo-game.ts), so chess.js stays out of the browser
 * too: the board is drawn from placement strings alone.
 */

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
/** Minutes after midnight as a 24-hour clock face. */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The engine's half-points as a chess score reads: 2 is 1, 1 is ½, 0 is 0, and 3 would be 1½. */
export function halfPoints(p: number): string {
  const whole = Math.floor(p / 2);
  if (p % 2 !== 1) return String(whole);
  return whole > 0 ? `${whole}½` : "½";
}

/** White is drawn in outline and Black filled, so the two sides read apart on a light square and on a dark one in the same
 *  ink. The filled pawn takes a text-presentation selector: on its own some systems draw it as a colour emoji. */
const GLYPH: Record<string, string> = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟︎",
};

export function ChessDemo({
  labels: l,
  rules,
  players,
  game,
  initial,
}: {
  labels: ChessDemoLabels;
  rules: ChessRules;
  players: DemoPlayers;
  game: DemoGame;
  /** The state to open on: the server-render tests draw every beat through this. The page never passes it. */
  initial?: Demo;
}) {
  const total = game.plies.length;
  const [s, act] = useReducer((st: Demo, a: Action) => reduce(st, a, total), initial ?? null, (seed: Demo | null) => seed ?? openingDemo());
  const root = useRef<HTMLDivElement>(null);
  const gateId = useId();

  // Where focus goes once the control that was pressed is gone: a check-in leaves the chip, the last +5 min leaves a
  // sentence, Replay starts the walk again. Without it a keyboard user is dropped onto the page.
  const focusNext = useRef<"next" | "checkin" | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    root.current?.querySelector<HTMLElement>(`[data-chess-focus="${focusNext.current}"]`)?.focus();
    focusNext.current = null;
  });

  const last = s.ply > 0 ? game.plies[s.ply - 1]! : null;
  const winner: Side = lastMover(total);
  const stepName = l[`step${s.step}` as const];
  const primaryIsReplay = s.step === STEPS[STEPS.length - 1];
  const status = resultShown(s)
    ? `${fill(l.stepStatus, { n: s.step, name: stepName })}. ${fill(l.won, { name: players[winner] })}`
    : fill(l.stepStatus, { n: s.step, name: stepName });

  return (
    <div ref={root} className="mkp-chess" data-testid="chess-demo" data-step={s.step}>
      <ol className="mkp-chess-steps" aria-label={l.steps}>
        {STEPS.map((n) => (
          <li key={n}>
            <button
              type="button"
              data-testid={`chess-step-${n}`}
              data-done={n < s.step ? "" : undefined}
              aria-current={n === s.step ? "step" : undefined}
              disabled={n > s.step}
              onClick={() => act({ type: "jump", step: n })}
            >
              <i aria-hidden="true">{n}</i>
              <span>{l[`step${n}` as const]}</span>
            </button>
          </li>
        ))}
      </ol>

      <section className="mkp-chess-card" aria-label={stepName} data-testid={`chess-beat-${s.step}`}>
        {s.step === 1 ? (
          <CheckIn
            l={l}
            s={s}
            players={players}
            onCheckIn={(side) => {
              focusNext.current = "next";
              act({ type: "checkIn", side });
            }}
            onExtend={() => {
              // The press that spends the last extension removes the button: hand focus to the check-in it was waiting on.
              if (s.left === 1) focusNext.current = "checkin";
              act({ type: "extend" });
            }}
          />
        ) : s.step === 2 ? (
          <Play l={l} s={s} players={players} game={game} lastFrom={last?.from} lastTo={last?.to} onSeek={(ply) => act({ type: "seek", ply })} />
        ) : s.step === 3 ? (
          <Validated l={l} game={game} />
        ) : (
          <Result l={l} rules={rules} players={players} winner={winner} total={total} />
        )}

        <div className="mkp-chess-foot">
          {s.step === 1 && !canNext(s) ? (
            <p className="mkp-chess-gate" id={gateId} data-testid="chess-gate">
              {l.gate}
            </p>
          ) : null}
          {/* One button, so focus stays on it when Next turns into Replay at the last beat. */}
          <button
            type="button"
            className="mkp-chess-btn"
            data-testid={primaryIsReplay ? "chess-replay" : "chess-next"}
            data-chess-focus="next"
            disabled={!primaryIsReplay && !canNext(s)}
            aria-describedby={s.step === 1 && !canNext(s) ? gateId : undefined}
            onClick={() => {
              if (primaryIsReplay) {
                focusNext.current = "checkin";
                act({ type: "replay" });
              } else act({ type: "next" });
            }}
          >
            {primaryIsReplay ? l.replay : l.next}
          </button>
        </div>
      </section>

      <p className="mkp-chess-sr" aria-live="polite" data-testid="chess-status">
        {status}
      </p>
      <p className="mkp-chess-contrast">
        <a href="#otb" data-testid="chess-otb-link">
          {l.contrast}
        </a>
      </p>
    </div>
  );
}

function Head({ l, chips }: { l: ChessDemoLabels; chips: { text: string; tone?: "ok" | "lilac" | "warn"; id?: string }[] }) {
  return (
    <div className="mkp-chess-head">
      <b>{fill(l.board, { n: BOARD })}</b>
      {chips.map((c) => (
        <span key={c.text} className="mkp-chess-chip" data-tone={c.tone ?? "warn"} data-testid={c.id}>
          {c.text}
        </span>
      ))}
    </div>
  );
}

function Dot({ side }: { side: Side }) {
  return <i className={`mkp-chess-dot mkp-chess-dot-${side}`} aria-hidden="true" />;
}

function CheckIn({
  l,
  s,
  players,
  onCheckIn,
  onExtend,
}: {
  l: ChessDemoLabels;
  s: Demo;
  players: DemoPlayers;
  onCheckIn: (side: Side) => void;
  onExtend: () => void;
}) {
  return (
    <>
      <Head l={l} chips={[{ text: l.camera, id: "chess-camera" }]} />
      <ul className="mkp-chess-players">
        {SIDES.map((side) => (
          <li key={side} className="mkp-chess-pl" data-side={side} data-here={s.here[side] ? "" : undefined} data-testid={`chess-player-${side}`}>
            <Dot side={side} />
            <span className="mkp-chess-nm">
              <small>{l[side]}</small>
              <b>{players[side]}</b>
            </span>
            <span className="mkp-chess-chip" data-tone={s.here[side] ? "ok" : "warn"} data-testid={`chess-chip-${side}`}>
              {s.here[side] ? l.here : l.missing}
            </span>
            {s.here[side] ? null : (
              <button type="button" className="mkp-chess-btn" data-ghost="" data-chess-focus="checkin" data-testid={`chess-checkin-${side}`} onClick={() => onCheckIn(side)}>
                {l.checkIn}
                <span className="mkp-chess-sr"> {players[side]}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="mkp-chess-closes-row">
        <p className="mkp-chess-closes" data-testid="chess-closes">
          {fill(l.closes, { time: clock(s.closesAt) })}
        </p>
        {canExtend(s) ? (
          <button type="button" className="mkp-chess-btn" data-testid="chess-extend" onClick={onExtend}>
            {fill(l.extend, { minutes: CHECKIN_EXTEND_STEP_MINUTES, left: s.left })}
          </button>
        ) : s.left === 0 && !bothIn(s) ? (
          <span className="mkp-chess-none" data-testid="chess-extend-none">
            {l.extendNone}
          </span>
        ) : null}
      </div>
      <p className="mkp-chess-answer" data-testid="chess-answer" aria-live="polite">
        {s.answer ? fill(l.answer, { minutes: s.answer.minutes, board: BOARD }) : null}
      </p>
    </>
  );
}

function Play({
  l,
  s,
  players,
  game,
  lastFrom,
  lastTo,
  onSeek,
}: {
  l: ChessDemoLabels;
  s: Demo;
  players: DemoPlayers;
  game: DemoGame;
  lastFrom: string | undefined;
  lastTo: string | undefined;
  onSeek: (ply: number) => void;
}) {
  const total = game.plies.length;
  const placement = game.placements[s.ply]!;
  const squares = cells(placement);
  const state = s.ply === 0 ? l.start : fill(l.after, { move: moveText(s.ply, game.plies[s.ply - 1]!.san) });
  const listed = (side: Side) =>
    piecesOf(placement)
      .filter((p) => p.side === side)
      .map((p) => `${l[`piece.${p.piece}` as const]} ${p.square}`)
      .join(", ");
  const label = fill(l.boardLabel, { state, white: `${l.white}: ${listed("white")}`, black: `${l.black}: ${listed("black")}` });

  return (
    <>
      <Head l={l} chips={[{ text: l.played, tone: "lilac" }]} />
      <div className="mkp-chess-game">
        <div className="mkp-chess-bwrap">
          <p className="mkp-chess-who">
            <Dot side="black" />
            <span>{players.black}</span>
          </p>
          <div className="mkp-chess-board" role="img" aria-label={label} data-testid="chess-board" data-ply={s.ply}>
            {squares.map((c) => (
              <span
                key={c.square}
                className="mkp-chess-sq"
                data-square={c.square}
                data-dark={c.dark ? "" : undefined}
                data-last={c.square === lastFrom || c.square === lastTo ? "" : undefined}
                data-to={c.square === lastTo ? "" : undefined}
                data-piece={c.piece ?? undefined}
              >
                {c.piece ? GLYPH[c.piece] : null}
              </span>
            ))}
          </div>
          <p className="mkp-chess-who">
            <Dot side="white" />
            <span>{players.white}</span>
          </p>
        </div>

        <div className="mkp-chess-side">
          <p className="mkp-chess-readout" aria-live="polite" data-testid="chess-ply">
            {state}
          </p>
          <div className="mkp-chess-ctl">
            <button type="button" className="mkp-chess-btn" data-ghost="" data-testid="chess-back" aria-disabled={s.ply === 0} onClick={() => onSeek(s.ply - 1)}>
              {l.moveBack}
            </button>
            <input
              type="range"
              min={0}
              max={total}
              step={1}
              value={s.ply}
              aria-label={l.seek}
              aria-valuetext={state}
              data-testid="chess-seek"
              onChange={(e) => onSeek(Number(e.target.value))}
            />
            <button type="button" className="mkp-chess-btn" data-ghost="" data-testid="chess-forward" aria-disabled={s.ply === total} onClick={() => onSeek(s.ply + 1)}>
              {l.moveForward}
            </button>
          </div>
          <ol className="mkp-chess-moves" aria-label={l.moves} data-testid="chess-moves">
            {movePairs(game).map((p) => (
              <li key={p.n}>
                <span className="mkp-chess-n">{p.n}.</span>
                {[p.white, p.black].map((m) =>
                  m ? (
                    <span key={m.ply} data-ply={m.ply} aria-current={m.ply === s.ply ? "true" : undefined}>
                      {m.san}
                    </span>
                  ) : null,
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}

function Validated({ l, game }: { l: ChessDemoLabels; game: DemoGame }) {
  return (
    <>
      <Head l={l} chips={[{ text: l.played, tone: "lilac" }, { text: l.validatedChip, tone: "ok", id: "chess-validated-chip" }]} />
      <p className="mkp-chess-h">{l.movesChecked}</p>
      <ol className="mkp-chess-checks" data-testid="chess-checks">
        {game.plies.map((p, i) => (
          <li key={i} style={{ "--i": i } as CSSProperties}>
            <span>{p.san}</span>
            <i aria-hidden="true">✓</i>
          </li>
        ))}
      </ol>
      <p className="mkp-chess-ok" data-testid="chess-validated">
        {fill(l.validatedLine, { count: game.plies.length })}
      </p>
      <p className="mkp-chess-note" data-testid="chess-illustration">
        {l.illustration}
      </p>
    </>
  );
}

function Result({
  l,
  rules,
  players,
  winner,
  total,
}: {
  l: ChessDemoLabels;
  rules: ChessRules;
  players: DemoPlayers;
  winner: Side;
  total: number;
}) {
  const rows = standings(winner, rules.points, players);
  return (
    <>
      <Head l={l} chips={[{ text: l.validatedChip, tone: "ok" }]} />
      <div className="mkp-chess-fin">
        <div className="mkp-chess-res" data-testid="chess-result">
          <b>{fill(l.won, { name: players[winner] })}</b>
          <span>{fill(l.ending, { method: l["method.checkmate"], n: moveNumber(total) })}</span>
        </div>
        <div className="mkp-chess-tw">
          <table className="mkp-chess-table" data-testid="chess-standings">
            <caption>{l.standings}</caption>
            <thead>
              <tr>
                <th scope="col">{l.rank}</th>
                <th scope="col">{l.player}</th>
                <th scope="col">{l.points}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const mine = r.name === players[winner];
                return (
                  <tr key={r.name} data-testid={`chess-row-${i}`} data-mine={mine ? "" : undefined}>
                    <td data-testid={`chess-rank-${i}`}>{r.rank}</td>
                    <td>
                      <span>{r.name}</span>
                      {r.rank < r.from ? (
                        <span className="mkp-chess-up" data-testid={`chess-up-${i}`}>
                          <span aria-hidden="true">▲{r.from - r.rank}</span>
                          <span className="mkp-chess-sr">{fill(l.movedUp, { n: r.from - r.rank })}</span>
                        </span>
                      ) : null}
                    </td>
                    <td data-testid={`chess-points-${i}`}>{halfPoints(r.points)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="mkp-chess-nobody" data-testid="chess-nobody">
        {l.nobody}
      </p>
    </>
  );
}
