// Per-sport overlay group 3 H6 - the "other" design's MATCH SCREENS, INTERIM: Starting soon, Result, Stream ended and, on the compositor only, Reconnecting are H11's
// (the signed mocks `g3m06d1`, drawn from the shared card layer). Until H11 lands the design draws the card the legacy bug has always drawn (`OverlayMatchCard`), in the
// core's card region beside this design's declared safe area, so a carrom or generic page keeps its match screens through the switch; H11 replaces this file's body
// with the shared drawing. The core names a card only when it has a region to lay it out in (`scene.card !== null`).
//
// A plain FUNCTION, not a child component: the legacy bug drew the same card inline in its own Component, and the stage tests read the card where the design returns
// it (`expandDesigns` expands a design's top Component only, so a card hidden inside a child would be invisible to them). Hookless either way.
import type { ReactNode } from "react";
import { OverlayMatchCard } from "../../overlay-slate";
import type { OverlayFrame } from "../types";

export function otherSceneCard(frame: OverlayFrame): ReactNode {
  const { scene, model, msg } = frame;
  if (scene.card === null) return null;
  return (
    <OverlayMatchCard
      model={model}
      msg={msg}
      sportKey={frame.sportKey}
      cricketToss={frame.live.cricketToss}
      carromToss={frame.live.carromToss}
      tennisToss={frame.live.tennisToss}
      {...(scene.scene !== null ? { card: scene.card } : {})}
    />
  );
}
