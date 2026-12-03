// Per-sport overlay T6b (slice 2) — the cricket SCENE cards (plan Task 6b Step 2; mock match-screens v2: Starting soon A,
// Result A, Stream ended A, Reconnecting A). The decisions are the core's (`sceneFor`, unchanged): this draws the card
// `frame.scene.card` names, and nothing when it names none. A pure function of the frame — no hook here; the countdown
// (`countdown.tsx`) and the result ladder (`result-card.tsx`) are the two children that hold state.
//
// Where each thing comes from: the pairing, tiles and totals are the model's (`frame.model`); the start, for the countdown,
// is the wire's raw `live.scheduledAtMs` (the model carries only its formatted label); the result sentence is the model's
// (`result`, and `resultShort` for the ladder); the top batter and bowler are the cricket FACE's (`faces.cricket.highlights`,
// R40 — the last read on which the cricket source was known); the Reconnecting card is the CAMERA's (the compositor's: the stream
// dropped) — a phone or browser whose score is stale draws no card, the core's stale marker rides beside the strip instead (G10 F2). No logo and no "SEAZN" text: the core draws the one Seazn mark (R14).
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { Countdown } from "./countdown";
import { Fit } from "./fit";
import { ResultCard } from "./result-card";
import { SceneCtx, SceneKicker, ScenePlate, ScoreBoxes, tileOf, metaOf } from "./scene-parts";

/** The two teams, each a code tile over the full name (a FIT line), a "vs" between. */
function Teams({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  const team = (i: 0 | 1): ReactNode => (
    <div className="cx-sn-team">
      <div className="cx-sn-tile" style={tileOf(model.sides[i], i)}>
        <span data-testid="cricket-scene-code" className="cx-sn-code">
          {model.sides[i].short}
        </span>
      </div>
      <Fit className="cx-sn-name" testId="cricket-scene-name">
        {model.sides[i].name}
      </Fit>
    </div>
  );
  return (
    <div className="cx-sn-teams">
      {team(0)}
      <span data-testid="cricket-scene-vs" className="cx-sn-vs">
        {msg("overlay.slate.vs")}
      </span>
      {team(1)}
    </div>
  );
}

/** The page's own start label, when it has one: the model's context while scheduled is `startLabel ?? "Not started"`, so
 *  the fallback word is no label at all. */
function startLabelOf(frame: OverlayFrame): string | null {
  const context = frame.model.header.context;
  return context === "" || context === frame.msg("overlay.header.notStarted") ? null : context;
}

function UpcomingCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, live, msg } = frame;
  const label = startLabelOf(frame);
  return (
    <ScenePlate kind="upcoming">
      <SceneCtx text={metaOf(model)} />
      <Teams frame={frame} />
      {live.status === "cancelled" ? (
        <p data-testid="cricket-scene-headline" className="cx-sn-big">
          {msg("overlay.status.cancelled")}
        </p>
      ) : live.scheduledAtMs === undefined ? (
        <p data-testid="cricket-scene-headline" className="cx-sn-big">
          {msg("overlay.scene.startingSoon")}
        </p>
      ) : (
        <>
          <Countdown scheduledAtMs={live.scheduledAtMs} msg={msg} />
          {label === null ? null : (
            <Fit className="cx-sn-sched" testId="cricket-scene-scheduled">
              {msg("overlay.scene.scheduled", { time: label })}
            </Fit>
          )}
        </>
      )}
    </ScenePlate>
  );
}

/** The Final scene's card on a fixture that is NOT over (the compositor's dormant path; R53): the score as it stands, never a
 *  winner, and the plain line that the match did not finish. */
function EndedCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  return (
    <ScenePlate kind="ended">
      <SceneKicker>{msg("overlay.scene.ended.title")}</SceneKicker>
      <ScoreBoxes model={model} markWinner={false} />
      <p data-testid="cricket-scene-line" className="cx-sn-line">
        {msg("overlay.scene.matchNotFinished")}
      </p>
    </ScenePlate>
  );
}

/** Reconnecting: who is playing, a calm lamp, and the one line naming the feed that dropped. No score — the strip has it. */
function ReconnectingCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, msg } = frame;
  return (
    <ScenePlate kind="reconnecting">
      <SceneCtx text={metaOf(model)} />
      <span data-testid="cricket-scene-lamp" className="cx-sn-lamp" aria-hidden="true" />
      <div className="cx-sn-pair">
        <Fit className="cx-sn-name" testId="cricket-scene-name">
          {model.sides[0].name}
        </Fit>
        <span data-testid="cricket-scene-vs" className="cx-sn-vs">
          {msg("overlay.slate.vs")}
        </span>
        <Fit className="cx-sn-name" testId="cricket-scene-name">
          {model.sides[1].name}
        </Fit>
      </div>
      <p data-testid="cricket-scene-line" className="cx-sn-line">
        {msg("overlay.scene.reconnecting.line")}
      </p>
    </ScenePlate>
  );
}

export function CricketScene({ frame }: { frame: OverlayFrame }): ReactNode {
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
      return <ReconnectingCard frame={frame} />;
  }
}
