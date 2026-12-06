// Per-sport overlay group 3 H6/H7 - the "other" design's test frames (carrom, generic): a REAL ledger (`server/overlay/__tests__/_ledgers.ts`,
// every payload parsed by the module's own schema and folded under the write path's gate) through the loader's own assembly (`_wire.ts`), then
// the model and the moment rules, so a frame here is one the page could be handed. INPUTS only: every expected value in the tests that use
// this comes from the engine (the module's own `summary()` / fold), the dictionary or the rulings, never from the design under test.
//
// The frame builders are the set design's (`set/__tests__/_set-frames.ts`: sport-agnostic - they read `rig.key`), re-exported so a test
// of this design holds ONE import. Every person and team name is made up. Leading underscore = helper, not a suite.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import { overlayTossOf } from "@/lib/overlay-toss";
import { tossMoment } from "@/lib/overlay-openers";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { HOME, AWAY, NAMES, SIDES, liveOf, msgOf, setFrame, uiMsgOf, withMoment } from "../../set/__tests__/_set-frames";
import type { OverlayFrame, SportDesign } from "../../types";

export { HOME, AWAY, NAMES, SIDES, liveOf, msgOf, setFrame, uiMsgOf, withMoment };
export type FrameOpts = NonNullable<Parameters<typeof setFrame>[1]>;

export const LOCALES = ["en", "es", "fr", "nl"] as const;

/** The design's markup for a frame. */
export const drawOf = (design: SportDesign, frame: OverlayFrame): string => renderToStaticMarkup(createElement(design.Component, { frame }));

const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<");
/** The text of the first element carrying `data-testid="<id>"` (tags stripped), or undefined. */
export const textOf = (html: string, id: string): string | undefined => {
  const m = new RegExp(`data-testid="${id}"[^>]*>([\\s\\S]*?)</(?:div|span|b|em|i|small|h\\d)>`).exec(html);
  return m === null ? undefined : decode(m[1]!.replace(/<[^>]*>/g, ""));
};
/** Every element carrying `data-testid="<id>"`: its opening tag (attributes) and its text. */
export function allOf(html: string, id: string): { tag: string; text: string }[] {
  return [...html.matchAll(new RegExp(`<([a-z0-9]+) ([^>]*data-testid="${id}"[^>]*)>([\\s\\S]*?)</\\1>`, "g"))].map((m) => ({ tag: m[2]!, text: decode(m[3]!.replace(/<[^>]*>/g, "")) }));
}

/** The frame the page held when `seq` was the tip (the recent window ends at it), and the moments the REAL rules raised for exactly that
 *  event: the rules are read from `seq - 1`, so an earlier event's moment is never in the list. */
export function tipOf(rig: LedgerRig, seq: number, opts: FrameOpts = {}): { frame: OverlayFrame; moments: OverlayMoment[] } {
  const frame = setFrame(rig, { ...opts, lastSeq: seq });
  const [a, b] = frame.model.sides;
  // The stage's own call (`stageIncoming`): the side CODES for the fallback line, the model's sides as the labels the rules name a side by.
  return { frame, moments: momentsFor(frame.sportKey, frame.live.recent ?? [], seq - 1, frame.msg, [a.short, b.short], [a, b]) };
}

/** A carrom ledger with only the toss written (no Start): the real producer's toss moment on air. */
export function carromTossFrame(firstBreak: 0 | 1, opts: FrameOpts = {}): { frame: OverlayFrame; rig: LedgerRig } {
  const rig = newLedger("carrom");
  rig.add("carrom.toss", { firstBreak: firstBreak === 0 ? HOME : AWAY });
  const base = setFrame(rig, opts);
  const sides = opts.sides ?? SIDES;
  const moment = tossMoment({
    toss: overlayTossOf(base.live),
    sideNames: [sides[0].name, sides[1].name],
    scoringStarted: base.live.scoringStarted ?? false,
    msg: base.msg,
  });
  if (moment === null) throw new Error("premise: the real producer stages the carrom toss");
  return { rig, frame: { ...base, onAir: { kind: "toss", moment }, phase: "hold" } };
}
