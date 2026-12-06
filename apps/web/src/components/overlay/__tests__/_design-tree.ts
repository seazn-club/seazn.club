// The stage's tree as the hook harness walks it, with each DESIGN element expanded in place (per-sport overlay T1).
//
// `renderIsland` never expands a child component, and since T1 everything the stage drew around its scorebug — the
// match card, the toss card, the sponsor slot, the moment slot — is drawn by `<design.Component frame />`, a child. A
// stage test passes this as `renderIsland`'s `expand` so it keeps reading those elements where they are drawn. Only the
// table's design components are expanded (they are hookless: a design only draws its frame); every other child stays an
// element, exactly as `walk` leaves it.
//
// THE RULE THIS RESTS ON (T1 review m1): a design's TOP component must hold no hook. This helper (and
// `designs/__tests__/design-contract.test.tsx`) calls `design.Component(props)` as a plain function, outside React; a
// hook there throws "Invalid hook call" or silently reads nothing. A design that needs state puts it in a child
// component, which `walk` leaves as an element for its own test to render.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DESIGN_BY_SPORT } from "../designs";
import { ClockGoalMoment } from "../designs/clock-goal/moments";
import type { OverlayFrame } from "../designs/types";
import { OverlaySceneBackdrop } from "../overlay-scene";

const DESIGN_COMPONENTS: ReadonlySet<unknown> = new Set(
  [...Object.values(DESIGN_BY_SPORT)].map((d) => d.Component),
);
/** Hookless CHILDREN a design draws its moment slot through: the clock-and-goal design (groups 1-2 G4b: football, hockey, ice hockey)
 *  keeps its slot in `ClockGoalMoment`, a child component. Expanded in place so a stage test reads
 *  `ovl-moment-slot` and its slab element where the design draws them. */
const EXPANDED_CHILDREN: ReadonlySet<unknown> = new Set([ClockGoalMoment]);

export function expandDesigns(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) expandDesigns(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  if (DESIGN_COMPONENTS.has(node.type) || EXPANDED_CHILDREN.has(node.type)) {
    return expandDesigns((node.type as (p: unknown) => ReactNode)(node.props), out);
  }
  return expandDesigns((node.props as { children?: ReactNode }).children, out);
}

/** The frame the stage handed its design — the one element the core draws the design through. */
export function frameOf(tree: readonly ReactElement[]): OverlayFrame | undefined {
  const el = tree.find((e) => DESIGN_COMPONENTS.has(e.type));
  return el === undefined ? undefined : (el.props as { frame: OverlayFrame }).frame;
}

/** The markup the design draws for the frame the stage handed it: its whole subtree, CHILDREN included, through React's own
 *  server renderer (per-sport overlay T6b: cricket draws its looks, scenes and moments in child components, which
 *  `expandDesigns` leaves as elements). The core's own siblings of the design — the scene carousel — are not in it. */
export function designMarkupOf(tree: readonly ReactElement[]): string {
  const el = tree.find((e) => DESIGN_COMPONENTS.has(e.type));
  return el === undefined ? "" : renderToStaticMarkup(el);
}

/** Is a scene's match card (warming, Result, Stream ended, Reconnecting) drawn, as the design draws it: the legacy bug's
 *  `OverlayMatchCard` (`ovl-slate`), cricket's own scene card (`cricket-scene`, since T6b's switch), or the clock-and-goal / set
 *  designs' signed cards (`gs-scene`, G6 - which draw no Reconnecting card on the score feed: the core's stale marker says it), or the other design's (`ot-sc`, group 3
 *  H11: chess, carrom, generic - the legacy bug's card is gone from every sport). */
export function sceneCardDrawn(tree: readonly ReactElement[]): boolean {
  return /data-testid="(ovl-slate|cricket-scene|gs-scene|ot-sc)"/.test(designMarkupOf(tree));
}

/** Is `scene` the one the core staged for the design (`frame.scene.scene`) - a scene is a decision, drawn or not by the design. */
export function sceneIs(tree: readonly ReactElement[], scene: string): boolean {
  return frameOf(tree)?.scene.scene === scene;
}

/** G10 F2: is the Reconnecting SCENE up — its backdrop mounted with `scene="reconnecting"`? On the phone and a browser source it is
 *  the one thing the scene draws (the card went; the stale marker is the line), so a test that asks "is Reconnecting on the
 *  screen" asks this, not `sceneCardDrawn`. */
export function reconnectingSceneUp(tree: readonly ReactElement[]): boolean {
  return tree.some((e) => e.type === OverlaySceneBackdrop && (e.props as { scene?: string }).scene === "reconnecting");
}
