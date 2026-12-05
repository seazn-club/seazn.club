"use client";
// Groups 1-2 G6 — the match-screen CARDS (football, hockey, ice hockey; tennis, badminton, table tennis, volleyball): Starting soon,
// Result, Stream ended and — on the compositor only — Reconnecting. Signed mock `g12m30a1` (R59), drawn in the house theme.
//
// R20 + R53: a card sits ALONE on its own plate. The wrapper (`.gs-scene`) is the core's card region (`--ovl-card-*`) and paints
// nothing; only the plate (`.gs-card`, `data-cover="card"`) is painted, so on a host that keeps its camera (the phone, a browser source)
// the video shows everywhere the card is not. The compositor's solid cover over a lost camera is the CORE's plate, never drawn here.
//
// The decisions are the core's (`sceneFor`, unchanged): this draws the card `frame.scene.card` names, and nothing when it names none.
// Reconnecting is the COMPOSITOR's line only ("Live stream reconnecting…", the camera or the stream lost): on the phone and a browser
// source the video is live and only the score is stale, which the core marks itself (`ovl-stale`, G10) — no card is drawn for it here.
//
// The one stateful child is `ResultHeadline` (the R59 c FIT: `result-lines.ts` is the pure rule, this measures); the rest is pure
// markup over `scene-view.ts`. `Fit` and `Countdown` are cricket's own children (the one fit rule, the one countdown).
import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { OverlaySide } from "@/lib/overlay-model";
import { Countdown } from "../cricket/countdown";
import { FIT_FLOOR, Fit } from "../cricket/fit";
import type { OverlayFrame } from "../types";
import { resultLines, type ResultLines, type ResultParts } from "./result-lines";
import { shootoutTallyOf } from "../clock-goal/labels";
import {
  isSetSport,
  periodCellsOf,
  creditedAfterPlayOf,
  pillOf,
  scorerRowsOf,
  scorerText,
  sentenceParts,
  setTableOf,
  sideLabel,
  startLabelOf,
  unitLineKey,
  winnerOf,
  type SetTable,
} from "./scene-view";

/** A side's tile colour when the model carries none (the legacy slate's pair, so the cards read alike). */
const FALLBACK_TILE = ["#7f1d1d", "#115e59"] as const;
const tileStyle = (side: OverlaySide, i: 0 | 1): CSSProperties => ({ background: side.colour ?? FALLBACK_TILE[i] });

/** The card's plate, alone in the region the core laid out. */
function Plate({ frame, card, children }: { frame: OverlayFrame; card: string; children: ReactNode }): ReactNode {
  return (
    <div data-testid="gs-scene" data-scene-card={card} data-sport={frame.sportKey} className="gs-scene">
      <div data-testid="gs-scene-card" data-cover="card" className={`gs-card gs-card--${card}`}>
        {children}
      </div>
    </div>
  );
}

/** Competition · stage (the stage pill): a FIT line; nothing is drawn when there is no text. */
function Pill({ text }: { text: string }): ReactNode {
  if (text === "") return null;
  return (
    <Fit className="gs-pill" testId="gs-scene-pill">
      {text}
    </Fit>
  );
}

/** Both sides, as the card's two named rows: a team as a code tile over its full name (R37: in full), a person or pair as one named row. */
function Pairing({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  const persons = model.sides.some((s) => s.kind === "person" || s.kind === "pair");
  if (!persons) {
    return (
      <div className="gs-tiles">
        {([0, 1] as const).map((i) => (
          <Fragment key={i}>
            {i === 1 ? (
              <span data-testid="gs-scene-vs" className="gs-vs">
                {msg("overlay.vs")}
              </span>
            ) : null}
            <div className="gs-team">
              <div data-testid="gs-scene-tile" className="gs-tile" style={tileStyle(model.sides[i], i)}>
                <b data-testid="gs-scene-code">{model.sides[i].short}</b>
              </div>
              <Fit className="gs-team-name" testId="gs-scene-name">
                {sideLabel(model.sides[i])}
              </Fit>
            </div>
          </Fragment>
        ))}
      </div>
    );
  }
  return (
    <div className="gs-rows">
      {([0, 1] as const).map((i) => (
        <Fragment key={i}>
          {i === 1 ? (
            <span data-testid="gs-scene-vs" className="gs-vsr">
              {msg("overlay.vs")}
            </span>
          ) : null}
          <div className="gs-row">
            <i className="gs-row-bar" style={{ background: model.sides[i].colour ?? "#b7aede" }} />
            <Fit className="gs-row-name" testId="gs-scene-name">
              {sideLabel(model.sides[i])}
            </Fit>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

function UpcomingCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { live, msg } = frame;
  const label = startLabelOf(frame);
  return (
    <Plate frame={frame} card="upcoming">
      <Pill text={pillOf(frame)} />
      <Pairing frame={frame} />
      {live.status === "cancelled" ? (
        <p data-testid="gs-scene-headline" className="gs-big">
          {msg("overlay.status.cancelled")}
        </p>
      ) : live.scheduledAtMs === undefined ? (
        <p data-testid="gs-scene-headline" className="gs-big">
          {msg("overlay.scene.startingSoon")}
        </p>
      ) : (
        <>
          <Countdown scheduledAtMs={live.scheduledAtMs} msg={msg} />
          {label === null ? null : (
            <Fit className="gs-sched" testId="gs-scene-scheduled">
              {msg("overlay.scene.scheduled", { time: label })}
            </Fit>
          )}
        </>
      )}
    </Plate>
  );
}

/**
 * The Result sentence on the measured ladder (R59 c). First paint is rung 1 (the server render, a browser source with JS still starting);
 * the layout effect corrects it before the browser paints a client render. The predicate is "this ONE line fits the headline box at the FIT
 * floor": a hidden, unwrapped probe in the headline's own face reads its natural width, which is compared with the box's — both painted
 * widths, so a scaled preview cancels. Re-measured when the box resizes and when the web fonts arrive.
 */
function ResultHeadline({ parts }: { parts: ResultParts }): ReactNode {
  const boxRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  // The ladder's identity, not the object's: the frame is rebuilt every read. NUL cannot occur in a sentence.
  const key = [parts.sentence("\u0001"), parts.winner, parts.winnerShort, parts.method ?? ""].join("\u0000");
  const [ladder, setLadder] = useState<{ key: string; lines: ResultLines; settled: boolean }>(() => ({ key, lines: resultLines(parts, () => true), settled: false }));
  useLayoutEffect(() => {
    const box = boxRef.current;
    const probe = probeRef.current;
    if (box === null || probe === null) return;
    const measure = () => {
      const room = box.getBoundingClientRect().width;
      if (!(room > 0)) return; // not laid out: every rung would read as too wide
      const fits = (text: string): boolean => {
        probe.textContent = text;
        return probe.getBoundingClientRect().width * FIT_FLOOR <= room;
      };
      setLadder({ key, lines: resultLines(parts, fits), settled: true });
    };
    measure();
    void document.fonts?.ready.then(measure);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
    // `parts` is rebuilt every render; its content is `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // A stale ladder (the sentence changed under it) is shown as its own first rung until the effect re-measures.
  const shown = ladder.key === key ? ladder.lines : resultLines(parts, () => true);
  return (
    // `data-result-ladder-settled` is the browser's own word that the ladder was MEASURED (a server render never carries it): the gallery waits on it.
    <div ref={boxRef} data-testid="gs-scene-headline" data-result-rung={String(shown.rung)} data-result-ladder-settled={ladder.key === key && ladder.settled ? "true" : undefined} className="gs-headbox">
      <Fit className="gs-head" testId="gs-scene-sentence">
        {shown.lines[0]}
      </Fit>
      {shown.lines[1] === undefined ? null : (
        <span data-testid="gs-scene-method" className="gs-method">
          {shown.lines[1]}
        </span>
      )}
      <span ref={probeRef} aria-hidden="true" className="gs-head gs-head-probe" />
    </div>
  );
}

/** A side's row on a clock-and-goal card: the code tile, the name, the figure (and, after a shoot-out, its tally in brackets). */
function SideRows({ frame, marks }: { frame: OverlayFrame; marks: boolean }): ReactNode {
  const { model } = frame;
  const w = marks ? winnerOf(frame) : null;
  // A shoot-out's tally in brackets beside each official figure (football, hockey); ice hockey's figure already credits the winner's goal.
  const tally = frame.sportKey === "icehockey" ? null : shootoutTallyOf(frame.live);
  return (
    <div className="gs-sides">
      {([0, 1] as const).map((i) => (
        <div key={i} data-testid="gs-scene-side" data-side={i} data-led={w === i ? "true" : "false"} className="gs-side">
          <div data-testid="gs-scene-tile" className="gs-side-tile" style={tileStyle(model.sides[i], i)}>
            <b data-testid="gs-scene-code">{model.sides[i].short}</b>
          </div>
          <Fit className="gs-side-name" testId="gs-scene-name">
            {sideLabel(model.sides[i])}
          </Fit>
          <div data-testid="gs-scene-figure" className="gs-figure">
            {w === i ? <i className="gs-mark" aria-hidden="true" /> : null}
            {model.sides[i].big}
            {tally === null ? null : <small data-testid="gs-scene-tally">({i === 0 ? tally.home : tally.away})</small>}
          </div>
        </div>
      ))}
    </div>
  );
}

function PeriodCells({ frame }: { frame: OverlayFrame }): ReactNode {
  const cells = periodCellsOf(frame);
  if (cells.length === 0) return null;
  return (
    <div data-testid="gs-scene-cells" className="gs-cells" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}>
      {cells.map((c) => (
        <div key={c.id} data-testid="gs-scene-cell" data-cell={c.id} className="gs-cell">
          <span className="gs-cell-label">{c.label}</span>
          <b className={c.live === true ? "gs-cell-live" : undefined}>{c.value}</b>
        </div>
      ))}
    </div>
  );
}

/** R59 a: the scorer row, per side as signed — the side's label, then each scorer; NO row at all when no scorer is named. */
function Scorers({ frame }: { frame: OverlayFrame }): ReactNode {
  const rows = scorerRowsOf(frame);
  if (rows.length === 0) return null;
  return (
    <div data-testid="gs-scene-scorers" className="gs-scorers">
      {rows.map((row) => (
        <div key={row.side} data-testid="gs-scene-scorer-row" data-side={row.side} className="gs-scorer-row">
          <em>{frame.model.sides[row.side].short}</em>
          <Fit className="gs-scorer-list" testId="gs-scene-scorer-list">
            {row.entries.map(scorerText).join(" · ")}
          </Fit>
        </div>
      ))}
    </div>
  );
}

function Tick(): ReactNode {
  return (
    <span className="gs-tick" data-testid="gs-scene-tick">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="#150b36" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** The set table: a head row, then one row per side (the winner ticked), one column per set the ENGINE's table holds, then the totals. */
function SetTableView({ frame, table }: { frame: OverlayFrame; table: SetTable }): ReactNode {
  const cols = table.rows[0].cells.length;
  const tracks = `var(--gs-tick-w) minmax(0, 1fr) repeat(${cols}, var(--gs-col-w)) var(--gs-tot-w)`;
  return (
    <div data-testid="gs-scene-table" data-columns={cols} className="gs-table" style={{ gridTemplateColumns: tracks }}>
      <span className="gs-th" />
      <span className="gs-th" />
      {table.heads.map((h, i) => (
        <span key={i} data-testid="gs-scene-th" className="gs-th">
          {h}
        </span>
      ))}
      {table.rows.map((row) => (
        <Fragment key={row.side}>
          <span className="gs-td gs-td--tick">{row.winner ? <Tick /> : null}</span>
          <span className={`gs-td gs-td--name${row.winner ? " gs-td--win" : ""}`}>
            <Fit className="gs-td-name" testId="gs-scene-name">
              {sideLabel(frame.model.sides[row.side])}
            </Fit>
          </span>
          {row.cells.map((c, i) => (
            <span key={i} data-testid="gs-scene-set" className={`gs-td${c.won === true ? " gs-td--w" : c.won === false ? " gs-td--d" : ""}`}>
              {c.value}
            </span>
          ))}
          <span data-testid="gs-scene-total" className={`gs-td gs-td--tot${row.winner ? " gs-td--totwin" : ""}`}>
            {row.total}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/** The Result card, and the decided Stream ended card (`scene.scene === "final"`: the result and both totals, nothing else, R16). */
function ResultCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, live, msg } = frame;
  const final = frame.scene.scene === "final";
  const parts = sentenceParts(frame);
  // I-1: a result credited after play shows ONLY who won and why - no figure, no played periods, scorers or set table.
  const credited = creditedAfterPlayOf(frame);
  const decided = model.decided;
  const set = isSetSport(frame.sportKey);
  const table = set ? setTableOf(frame) : null;
  const word = model.header.context;
  const noResult = live.outcome?.kind === "no_result" || (!decided && (live.status === "abandoned" || live.status === "cancelled"));
  // The headline of a decided match without a winner to name: a credited result's own sentence (a forfeit), a draw's word.
  const plain = decided && parts === null ? (model.result ?? (live.outcome?.kind === "draw" ? msg("matchCentre.result.draw") : msg("overlay.slate.endedHeadline"))) : null;
  const headline = decided ? plain : noResult ? msg("matchCentre.result.no_result") : word !== "" ? word : msg("overlay.slate.endedHeadline");
  const kicker = !decided && noResult && word !== "" ? word : null;
  return (
    <Plate frame={frame} card="result">
      <Pill text={pillOf(frame, decided && !final ? msg("overlay.slate.pillResult") : undefined)} />
      {kicker === null ? null : (
        <small data-testid="gs-scene-kicker" className="gs-kicker">
          {kicker}
        </small>
      )}
      {parts !== null ? (
        <ResultHeadline parts={parts} />
      ) : (
        <div data-testid="gs-scene-headline" className="gs-headbox">
          <Fit className="gs-head" testId="gs-scene-sentence">
            {headline ?? ""}
          </Fit>
        </div>
      )}
      {credited === null ? null : (
        <Fit className="gs-reason" testId="gs-scene-reason">
          {credited.reason}
        </Fit>
      )}
      {credited !== null ? null : (
        <>
          {decided && set && !final ? (
            <span data-testid="gs-scene-unit" className="gs-unit">
              {msg(unitLineKey(frame.sportKey))}
            </span>
          ) : null}
          {set ? (
            table === null ? null : <SetTableView frame={frame} table={table} />
          ) : (
            <>
              <SideRows frame={frame} marks={decided} />
              {decided && !final ? <PeriodCells frame={frame} /> : null}
              {decided && !final ? <Scorers frame={frame} /> : null}
            </>
          )}
        </>
      )}
    </Plate>
  );
}

/** The Final scene's card on a fixture that is NOT over (the compositor's dormant path; R53): the score as it stands, never a winner. */
function EndedCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { msg } = frame;
  const set = isSetSport(frame.sportKey);
  const table = set ? setTableOf(frame) : null;
  return (
    <Plate frame={frame} card="ended">
      <Pill text={pillOf(frame)} />
      <small data-testid="gs-scene-kicker" className="gs-kicker">
        {msg("overlay.scene.ended.title")}
      </small>
      <div data-testid="gs-scene-headline" className="gs-headbox">
        <Fit className="gs-head" testId="gs-scene-sentence">
          {msg("overlay.scene.matchNotFinished")}
        </Fit>
      </div>
      {set ? table === null ? null : <SetTableView frame={frame} table={table} /> : <SideRows frame={frame} marks={false} />}
    </Plate>
  );
}

/** Reconnecting, the COMPOSITOR's: who is playing, a calm lamp, the one line naming what dropped. No score — the bug / box keeps it. */
function ReconnectingCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  return (
    <Plate frame={frame} card="reconnecting">
      <Pill text={pillOf(frame)} />
      <span data-testid="gs-scene-lamp" className="gs-lamp" aria-hidden="true" />
      <Fit className="gs-pairing" testId="gs-scene-pairing">
        {`${sideLabel(model.sides[0]).toUpperCase()} ${msg("overlay.vs")} ${sideLabel(model.sides[1]).toUpperCase()}`}
      </Fit>
      <p data-testid="gs-scene-line" className="gs-line">
        {msg("overlay.scene.reconnecting.line")}
      </p>
    </Plate>
  );
}

export function GroupScene({ frame }: { frame: OverlayFrame }): ReactNode {
  switch (frame.scene.card) {
    case null:
      return null;
    case "upcoming":
      return <UpcomingCard frame={frame} />;
    case "result":
      return <ResultCard frame={frame} />;
    case "ended":
      return <EndedCard frame={frame} />;
    case "reconnecting":
      // The core names this card for the compositor alone (a lost camera or stream, R28 as amended by R63): on the phone and a browser source
      // the video is live, the score is stale, and the core draws its stale marker instead (G10 F2) without naming a card.
      return <ReconnectingCard frame={frame} />;
  }
}
