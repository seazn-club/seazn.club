"use client";
// Per-sport overlay T6b (slice 2) — the Result scene card (mock Result A): the result sentence on the measured ladder, both
// totals, the top batter and bowler. The one scene card that holds state, so it is a CHILD the hookless top component
// renders (T1 review m1): `useResultRung` measures the ladder's three probes against the plate and steps down (full →
// short → short smaller → the highlights give way), exactly as the legacy Result card does — the same rule, one authority
// (`result-ladder.ts`, owner ruling 1, 2026-10-19).
//
// A match with no verdict draws no ladder and no highlights: the status word over the dictionary's no-result line, and the
// score as it stood. A held fixture (a level result awaiting the organiser's settle) is NOT a no-result: its own word is
// the headline, never a claim the fixture has not made.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { OVERLAY_VOID_STATUSES } from "@/lib/overlay-model";
import { RESULT_RUNG_NAMES, resultLadderTexts } from "../../result-ladder";
import { useResultRung } from "../../use-result-rung";
import { Fit } from "./fit";
import { drawnName } from "../shared/names";
import { SceneCtx, SceneKicker, ScenePlate, ScoreBoxes, metaOf } from "./scene-parts";

/** The statuses that end a match with no result at all (a verdict-less abandon or cancel), against a held one. Derived from
 *  the overlay's one void list (`OVERLAY_VOID_STATUSES`, which `overlay-model.test.ts` holds equal to the console's) rather
 *  than typed again here: a forfeit is the third void status, and it is NOT a no-result — it carries a verdict, the award. */
const isNoResultStatus = (status: string): boolean => OVERLAY_VOID_STATUSES.has(status) && status !== "forfeited";

function Highlights({ frame }: { frame: OverlayFrame }): ReactNode {
  const hl = frame.faces.cricket?.highlights ?? null;
  const rows = (
    [
      ["batter", hl?.batter, "overlay.slate.topBatter"],
      ["bowler", hl?.bowler, "overlay.slate.topBowler"],
    ] as const
  ).filter((r) => r[1] !== undefined);
  if (rows.length === 0) return null;
  return (
    <div data-testid="cricket-scene-highlights" className="cx-sn-hls">
      {rows.map(([role, item, key]) => (
        <div key={role} data-testid="cricket-scene-highlight" data-role={role} className="cx-sn-hl">
          <small className="cx-sn-hl-role">{frame.msg(key)}</small>
          {/* R22: initial + surname; a name the consent layer masked is drawn as it came. `item.detail` is the loader's English
              literal ("SR 142.9"): never drawn here — it is routed to the loader, which owes a structured field. */}
          <Fit className="cx-sn-name cx-sn-name--hl" testId="cricket-scene-highlight-name">
            {drawnName(item)}
          </Fit>
          <b data-testid="cricket-scene-highlight-line" className="cx-sn-hl-fig">
            {item!.line}
          </b>
        </div>
      ))}
    </div>
  );
}

export function ResultCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, live, msg } = frame;
  const decided = model.decided;
  // Above any return: a hook runs on every render. Null (no ladder) for a match with no verdict.
  const ladder = decided ? resultLadderTexts(model.result ?? msg("overlay.slate.endedHeadline"), model.resultShort) : null;
  const { rung, settled, cardRef, probeRefs } = useResultRung(ladder);

  const word = model.header.context;
  const noResultLine = msg("matchCentre.result.no_result");
  const noResult = live.outcome?.kind === "no_result" || isNoResultStatus(live.status);
  const headline = ladder !== null ? ladder[Math.min(rung, 2)]! : noResult ? noResultLine : word !== "" ? word : msg("overlay.slate.endedHeadline");
  const kicker = ladder === null && noResult && word !== "" ? word : null;

  return (
    <ScenePlate
      kind="result"
      plateRef={cardRef}
      after={
        ladder === null ? null : (
          // The ladder's probes: each rung once, hidden and unwrapped, OUTSIDE the plate (`.cx-sn-probes` is a 0 x 0 clipping box).
          <span className="cx-sn-probes" aria-hidden="true">
            {ladder.map((text, i) => (
              <span
                key={i}
                data-testid="cricket-scene-probe"
                className={`cx-sn-head cx-sn-head-probe${i === 2 ? " cx-sn-head--compact" : ""}`}
                ref={(el) => {
                  probeRefs.current[i] = el;
                }}
              >
                {text}
              </span>
            ))}
          </span>
        )
      }
    >
      <SceneCtx text={metaOf(model, decided ? msg("overlay.slate.pillResult") : undefined)} />
      {kicker === null ? null : <SceneKicker>{kicker}</SceneKicker>}
      <p
        data-testid="cricket-scene-headline"
        className={`cx-sn-head${ladder === null ? "" : ` cx-sn-head--${RESULT_RUNG_NAMES[rung]}`}`}
        data-result-rung={ladder === null ? undefined : RESULT_RUNG_NAMES[rung]}
        data-result-ladder-settled={settled ? "true" : undefined}
      >
        {headline}
      </p>
      <ScoreBoxes model={model} markWinner={decided} />
      {decided && rung !== 3 ? <Highlights frame={frame} /> : null}
    </ScenePlate>
  );
}
