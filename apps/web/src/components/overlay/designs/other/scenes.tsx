"use client";
// Per-sport overlay group 3 H11 - the "other" design's MATCH SCREENS (chess = `boardgame`, carrom, generic): Starting soon, Result, Stream ended (decided, undecided, abandoned) and - on the
// compositor only - Reconnecting. Signed mock `g3m06d1` (R59), drawn in the house theme; `scene-view.ts` decides WHAT each says from the frame, this only draws it.
//
// R20 + R53: a card sits ALONE on its own plate. The wrapper (`.ot-sc`) is the core's card region (`--ovl-card-*`) and paints nothing; only the plate (`.ot-sc-card`, `data-cover="card"`) is
// painted, so on a host that keeps its camera (the phone, a browser source) the video shows everywhere the card is not. The compositor's solid cover over a lost camera is the CORE's backdrop,
// never drawn here. There is NO Seazn logo in a card: the core's watermark is the one (R14 / R24).
//
// The decisions are the core's (`sceneFor`, unchanged): this draws the card `frame.scene.card` names, and nothing when it names none. Reconnecting is the COMPOSITOR's line only ("Live stream
// reconnecting..."): on the phone and a browser source the video is live and only the score is stale, which the core marks itself (`ovl-stale`, G10) - no card is drawn for it here.
//
// The stateful children are `Ladder` (the measured headline: the names, else the codes - `scene-view.ts` says which two) and cricket's own `Fit` and `Countdown` (the one fit rule, the one
// countdown). The cards themselves are plain functions of the frame.
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { chessFactsOf } from "@/lib/overlay-board-facts";
import type { OverlaySide } from "@/lib/overlay-model";
import { Countdown } from "../cricket/countdown";
import { FIT_FLOOR, Fit } from "../cricket/fit";
import { bugLabelsOf, sideName } from "../shared/names";
import { startLabelOf } from "../shared/scene-view";
import type { OverlayFrame } from "../types";
import { Pawn } from "./box-shell";
import { pickLadderRung } from "./ladder-pick";
import { figureOf, factOf, noResultOf, pillOf, resultViewOf, scoreText, type Headline, type ResultView } from "./scene-view";

/** The plate, alone in the region the core laid out. A plain function (see `otherSceneCard`): the stage tests read the card's markup where the design returns it. */
function plate(frame: OverlayFrame, card: string, children: ReactNode): ReactNode {
  return (
    <div data-testid="ot-sc" data-scene-card={card} data-scene={frame.scene.scene ?? undefined} data-sport={frame.sportKey} className="ot-sc">
      <div data-testid="ot-sc-card" data-cover="card" className={`ot-sc-card ot-sc-card--${card}`}>
        {children}
      </div>
    </div>
  );
}

/** The header bar: the pill (RESULT, the competition, the stage) at the left, at the right the sport's fact or the DRAW flag. Nothing is drawn when it would be empty. */
function Head({ pill, fact, flag, msg }: { pill: string; fact: string | null; flag: boolean; msg: OverlayFrame["msg"] }): ReactNode {
  if (pill === "" && fact === null && !flag) return null;
  return (
    <div className="ot-sc-hd">
      {pill === "" ? (
        <span />
      ) : (
        <span data-testid="ot-sc-pill" className="ot-sc-pill">
          {pill}
        </span>
      )}
      {flag ? (
        <b data-testid="ot-sc-flag" className="ot-sc-flag">
          {msg("overlay.moment.draw")}
        </b>
      ) : fact === null ? null : (
        <span data-testid="ot-sc-fact" className="ot-sc-fact">
          {fact}
        </span>
      )}
    </div>
  );
}

// Every Fit on a match screen is `exact`: it reads the FRACTIONAL widths, because `scrollWidth` / `clientWidth` are rounded integers and a line up to a pixel over its box reads as fitting - and the
// browser, which compares the real fractions, then ellipsises its last letters with room left to shrink (a tie-break sentence read "...RAPID TIE-BRE..." at 0.016 px over). `exact` is for a box with no
// padding or border of its own; the side name (`ot-sc-side-name`, padded) is the one Fit here that keeps the integer read.
/** One rung of a ladder: the plain text the probe measures, and the node drawn when it is chosen. */
interface Rung {
  text: string;
  node: ReactNode;
}

/**
 * A headline on a measured ladder. Rung 1 is the line as written (the names); the next is its short form (the codes), taken only when the rung before does not fit ONE line at the FIT floor
 * (75 %, so a 72 px base never reads under 54 px, and a 46 px one never under 34.5). First paint is rung 1 (the server render, a browser source with JS still starting); the layout effect
 * corrects it before the browser paints a client render. The predicate is "this ONE line fits the box at the floor": a hidden, unwrapped probe in the headline's own face reads its natural width,
 * which is compared with the box's - both painted widths, so a scaled preview cancels. Re-measured when the box resizes and when the web fonts arrive. The last rung is always taken when none fits
 * (`Fit` then ends it in an ellipsis; nothing is ever drawn smaller than the floor). A headline that `wraps` (the credited sentence: no facts under it) never ends in an ellipsis: when even the last
 * rung is wider than the box at the floor it is drawn AT the floor on as many lines as it needs (`pickLadderRung`; the sheet's `--wrap` rule), and the rung stays 1 or 2.
 */
function Ladder({ rungs, ids, className, wraps = false }: { rungs: readonly Rung[]; ids: { box: string; text: string; probe: string }; className: string; wraps?: boolean }): ReactNode {
  const boxRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  // The ladder's identity, not the array's: the frame is rebuilt every read. NUL cannot occur in a sentence.
  const key = rungs.map((r) => r.text).join("\u0000");
  const [state, setState] = useState<{ key: string; rung: number; wrap: boolean; settled: boolean }>(() => ({ key, rung: 0, wrap: false, settled: false }));
  useLayoutEffect(() => {
    const box = boxRef.current;
    const probe = probeRef.current;
    if (box === null || probe === null) return;
    const measure = () => {
      const room = box.getBoundingClientRect().width;
      if (!(room > 0)) return; // not laid out: every rung would read as too wide
      const { rung, wrap } = pickLadderRung(
        rungs.length,
        room,
        FIT_FLOOR,
        (i) => {
          probe.textContent = rungs[i]!.text;
          return probe.getBoundingClientRect().width;
        },
        wraps,
      );
      // The probe is left holding the last rung the walk measured BEFORE the last one (the gallery reads it: "rung 2 is taken only when rung 1 does not fit"), whatever the wrap decision measured.
      probe.textContent = rungs[Math.min(rung, Math.max(rungs.length - 2, 0))]!.text;
      setState({ key, rung, wrap, settled: true });
    };
    measure();
    void document.fonts?.ready.then(measure);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
    // `rungs` is rebuilt every render; its content is `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // A stale ladder (the sentence changed under it) is shown as its own first rung until the effect re-measures.
  const shown = state.key === key ? state.rung : 0;
  const wrapped = state.key === key && state.wrap;
  return (
    // `data-result-ladder-settled` is the browser's own word that the ladder was MEASURED (a server render never carries it): the gallery waits on it.
    <div
      ref={boxRef}
      data-testid={ids.box}
      data-result-rung={String(shown + 1)}
      data-result-ladder-settled={state.key === key && state.settled ? "true" : undefined}
      className="ot-sc-headbox"
    >
      {wrapped ? (
        // At the floor, on as many lines as it needs: a plain block, no Fit (a wrapping line always "fits" its width, so Fit would leave it at the full size). The sheet's `--wrap` rule IS the floor (`--cx-fit`).
        <div data-testid={ids.text} className={`${className} ${className}--wrap`}>
          {rungs[shown]!.node}
        </div>
      ) : (
        <Fit exact className={className} testId={ids.text}>
          {rungs[shown]!.node}
        </Fit>
      )}
      <span ref={probeRef} aria-hidden="true" data-testid={ids.probe} className={`${className}-probe`} />
    </div>
  );
}

/** The scoreline's rungs as lines: the names (then the codes) either side of the figures, the figures in the live colour. */
function scoreRungs(headline: Extract<Headline, { kind: "score" }>): Rung[] {
  return headline.rungs.map((r) => ({
    text: scoreText(r),
    node: (
      <>
        {r.left} <b>{r.figures[0]}</b> – <b>{r.figures[1]}</b> {r.right}
      </>
    ),
  }));
}

/** A plain headline (no ladder: a short fixed word). */
function Plain({ text, big = false, muted = false }: { text: string; big?: boolean; muted?: boolean }): ReactNode {
  return (
    <div data-testid="ot-sc-headline" className="ot-sc-headbox">
      <Fit exact className={`ot-sc-plain${big ? " ot-sc-plain--big" : ""}${muted ? " ot-sc-plain--muted" : ""}`} testId="ot-sc-plain">
        {text}
      </Fit>
    </div>
  );
}

function Facts({ view }: { view: ResultView }): ReactNode {
  if (view.cells.length === 0) return null;
  return (
    <div data-testid="ot-sc-cells" className="ot-sc-cells">
      {view.cells.map((c) => (
        <div key={c.id} data-testid="ot-sc-cell" data-cell={c.id} className="ot-sc-cell">
          <span data-testid="ot-sc-cell-label" className="ot-sc-cell-label">
            {c.label}
          </span>
          <Fit exact className={`ot-sc-cell-value${c.accent === true ? " ot-sc-cell-value--accent" : ""}`} testId="ot-sc-cell-value">
            {c.value}
          </Fit>
        </div>
      ))}
    </div>
  );
}

/** The two sides as named rows with their figures (Stream ended's undecided card, an abandoned match's). Nobody is a winner here. */
function Sides({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model } = frame;
  return (
    <div className="ot-sc-sides">
      {([0, 1] as const).map((i) => {
        const s = model.sides[i];
        const withSub = s.sub !== undefined && figureOf(s) !== "–";
        return (
          <div key={i} data-testid="ot-sc-side" data-side={i} data-led={model.decided && s.led ? "true" : "false"} className="ot-sc-side" style={{ borderLeftColor: s.colour ?? "#3a2a6e" }}>
            <Fit className="ot-sc-side-name" testId="ot-sc-side-name">
              {sideName(s)}
            </Fit>
            <b data-testid="ot-sc-figure" className="ot-sc-figure">
              {withSub ? (
                <>
                  {s.big} <small>{s.sub}</small>
                </>
              ) : (
                figureOf(s)
              )}
            </b>
          </div>
        );
      })}
    </div>
  );
}

/** The home side's chess colour, the away side's the other; null where chess names none (colours off) and for every other sport. */
function colourOf(frame: OverlayFrame, side: 0 | 1): "white" | "black" | null {
  if (frame.sportKey !== "boardgame") return null;
  const home = chessFactsOf(frame.live.summary, frame.live.outcome).colourOfHome;
  return home === null ? null : (side === 0) === (home === "W") ? "white" : "black";
}

/** Both sides of Starting soon: each its box label (R49 / R51) on a tile in the side's colour, its name beneath (R37), a "v" between. */
function Teams({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  const labels = bugLabelsOf(model.sides);
  return (
    <div className="ot-sc-teams">
      {([0, 1] as const).map((i) => {
        const side: OverlaySide = model.sides[i];
        const colour = colourOf(frame, i);
        return (
          <Fragment key={i}>
            {i === 1 ? (
              <span data-testid="ot-sc-vs" className="ot-sc-vs">
                {msg("overlay.vs")}
              </span>
            ) : null}
            <div data-testid="ot-sc-team" data-side={i} className="ot-sc-team">
              <div data-testid="ot-sc-tile" className="ot-sc-tile" style={{ borderTopColor: side.colour ?? "#b7aede" }}>
                {colour === null ? null : (
                  <i className={`ot-sc-mark ot-tile--${colour}`} data-mark={colour}>
                    <Pawn />
                  </i>
                )}
                <Fit exact className="ot-sc-code" testId="ot-sc-code">
                  {labels[i]!}
                </Fit>
              </div>
              <Fit exact className="ot-sc-name" testId="ot-sc-name">
                {sideName(side)}
              </Fit>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/** Each card is a plain function of the frame (hookless: the stateful pieces are the children it renders), called by `otherSceneCard`, so the plate's markup is where the design returns it. */
function upcomingCard(frame: OverlayFrame): ReactNode {
  const { live, msg } = frame;
  const label = startLabelOf(frame);
  return plate(
    frame,
    "upcoming",
    <>
      <Head pill={pillOf(frame)} fact={factOf(frame)} flag={false} msg={msg} />
      <Teams frame={frame} />
      {live.status === "cancelled" ? (
        <Plain text={msg("overlay.status.cancelled")} big />
      ) : live.scheduledAtMs === undefined ? (
        <Plain text={msg("overlay.scene.startingSoon")} big />
      ) : (
        <div className="ot-sc-count">
          <Countdown scheduledAtMs={live.scheduledAtMs} msg={msg} />
          {label === null ? null : (
            <Fit exact className="ot-sc-sched" testId="ot-sc-sched">
              {msg("overlay.scene.scheduled", { time: label })}
            </Fit>
          )}
        </div>
      )}
    </>,
  );
}

/** The Result card, and the decided Stream ended card (`scene.scene === "final"`: the same facts, the pill without the RESULT word). */
function resultCard(frame: OverlayFrame): ReactNode {
  const { model, msg } = frame;
  const final = frame.scene.scene === "final";
  if (model.decided) {
    const view = resultViewOf(frame);
    return plate(
      frame,
      "result",
      <>
        <Head pill={pillOf(frame, final ? undefined : msg("overlay.slate.pillResult"))} fact={factOf(frame)} flag={view.flag} msg={msg} />
        <Ladder
          className="ot-sc-title"
          ids={{ box: "ot-sc-headline", text: "ot-sc-title", probe: "ot-sc-probe" }}
          rungs={view.headline.kind === "score" ? scoreRungs(view.headline) : view.headline.rungs.map((text) => ({ text, node: text }))}
          wraps={view.headline.kind === "text"}
        />
        {view.sentence === null ? null : (
          <Ladder
            className="ot-sc-sentence"
            ids={{ box: "ot-sc-sentence-box", text: "ot-sc-sentence", probe: "ot-sc-sentence-probe" }}
            rungs={view.sentence.map((text) => ({ text, node: text }))}
          />
        )}
        <Facts view={view} />
      </>,
    );
  }
  // No verdict: a match that stopped (abandoned, cancelled, a no-result outcome) says so with the model's status word; any other undecided card says the model's own word or MATCH ENDED.
  const word = model.header.context;
  const none = noResultOf(frame);
  return plate(
    frame,
    "result",
    <>
      <Head pill={pillOf(frame)} fact={factOf(frame)} flag={false} msg={msg} />
      {none && word !== "" ? (
        <small data-testid="ot-sc-kicker" className="ot-sc-kicker">
          {word}
        </small>
      ) : null}
      <Plain text={none ? msg("matchCentre.result.no_result") : word !== "" ? word : msg("overlay.slate.endedHeadline")} big />
      <Sides frame={frame} />
    </>,
  );
}

/** The Final scene's card on a fixture that is NOT over (the compositor's dormant path; R53): the score as it stands, never a winner. */
function endedCard(frame: OverlayFrame): ReactNode {
  const { msg } = frame;
  return plate(
    frame,
    "ended",
    <>
      <Head pill={pillOf(frame)} fact={factOf(frame)} flag={false} msg={msg} />
      <small data-testid="ot-sc-kicker" className="ot-sc-kicker">
        {msg("overlay.scene.ended.title")}
      </small>
      <Sides frame={frame} />
      <Plain text={msg("overlay.scene.matchNotFinished")} muted />
    </>,
  );
}

/** Reconnecting, the COMPOSITOR's: a calm lamp, who is playing, the one line naming what dropped. No score - the box keeps it. */
function reconnectingCard(frame: OverlayFrame): ReactNode {
  const { model, msg } = frame;
  return plate(
    frame,
    "reconnecting",
    <>
      <Head pill={pillOf(frame)} fact={factOf(frame)} flag={false} msg={msg} />
      <div className="ot-sc-rc">
        <span data-testid="ot-sc-lamp" className="ot-sc-lamp" aria-hidden="true" />
        <div className="ot-sc-rc-text">
          <Fit exact className="ot-sc-pairing" testId="ot-sc-pairing">
            {`${sideName(model.sides[0]).toUpperCase()} ${msg("overlay.vs")} ${sideName(model.sides[1]).toUpperCase()}`}
          </Fit>
          <p data-testid="ot-sc-line" className="ot-sc-line">
            {msg("overlay.scene.reconnecting.line")}
          </p>
        </div>
      </div>
    </>,
  );
}

/** The card the core named, or nothing. A plain FUNCTION, not a child component: the stage tests read the card where the design returns it (`expandDesigns` expands a design's top Component
 *  only, so a card hidden inside a child component would be invisible to them). Hookless; the stateful pieces are the children it renders. */
export function otherSceneCard(frame: OverlayFrame): ReactNode {
  switch (frame.scene.card) {
    case null:
      return null;
    case "upcoming":
      return upcomingCard(frame);
    case "result":
      return resultCard(frame);
    case "ended":
      return endedCard(frame);
    case "reconnecting":
      // The core names this card for the compositor alone (a lost camera or stream, R28 as amended by R63): on the phone and a browser source the video is live, the score is stale, and the
      // core draws its stale marker instead (G10 F2) without naming a card.
      return reconnectingCard(frame);
  }
}
