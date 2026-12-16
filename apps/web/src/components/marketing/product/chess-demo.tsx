"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useReducer, useRef, type CSSProperties } from "react";
import type { ChessDemoLabels } from "./chess-demo-labels";
import { CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import {
  BOARD,
  RESULT_METHOD,
  SIDES,
  STEPS,
  bothIn,
  canExtend,
  canNext,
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
import type { RoomT } from "@/components/public-site/match-room/room-copy";

// The product's own board, the one the spectators' watch page draws (chessground, cburnett pieces, the room's tan squares):
// client-only and lazy, exactly as watch-board.tsx mounts it. chessground is GPL-3.0 and may be imported ONLY by
// match-room/board-loader.ts (licence-isolation.test.ts), so this reaches it through the room's Board and nothing else.
const Board = dynamic(() => import("@/components/public-site/match-room/board"), { ssr: false });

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
 * Opera Game with its positions already computed on the server (chess-demo-game.ts), so this file carries no chess library:
 * the board is the product's own, handed one full FEN and the last move's squares per ply. Its code (and the chess.js it
 * reads check from) loads lazily, in its own chunk, when the game beat first shows.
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

const noop = () => {};

/** The board's translator. A view-only board never opens its promotion picker, the one place the board reads its translator
 *  (chessground binds no events, so no move is ever made on it), so nothing here is ever asked. Were that to change, this
 *  refuses by name rather than print a raw key on a public page. */
export const NEVER_ASKED: RoomT = (key) => {
  throw new Error(`chess demo board: asked to translate "${key}", but a view-only board never opens its promotion picker`);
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
              {/* The number is part of the button's name ("2 Play"). On a phone the name is hidden to the eye and left to a screen reader. */}
              <i>{n}</i> <span>{l[`step${n}` as const]}</span>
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
          <Play l={l} s={s} players={players} game={game} onSeek={(ply) => act({ type: "seek", ply })} />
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
  onSeek,
}: {
  l: ChessDemoLabels;
  s: Demo;
  players: DemoPlayers;
  game: DemoGame;
  onSeek: (ply: number) => void;
}) {
  const total = game.plies.length;
  const fen = game.fens[s.ply]!;
  const placement = fen.split(" ")[0]!;
  const last = s.ply > 0 ? game.plies[s.ply - 1]! : null;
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
          {/* chessground draws its own DOM, so the name and the position's description live on this wrapper, rebuilt per ply.
              The box is square from the first paint, so the page does not jump when the board's chunk arrives. */}
          <div className="mkp-chess-board" role="img" aria-label={label} data-testid="chess-board" data-ply={s.ply}>
            <Board fen={fen} orientation="white" lastMove={last ? [last.from, last.to] : null} movable={false} viewOnly syncKey={0} onMove={noop} label={label} t={NEVER_ASKED} />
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
          <span>{fill(l.ending, { method: l[`method.${RESULT_METHOD}`], n: moveNumber(total) })}</span>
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
