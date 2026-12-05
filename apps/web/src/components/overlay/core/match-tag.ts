// The match tag (spec R9, §6.2): "T20 SEMI-FINAL · HAWKS v ROYALS", top-left, hidden by default. It shows WITH the over
// card and the innings card, and for its first `MATCH_TAG_ON_LOAD_MS` after the page loads. A frame field, not an
// on-air item (Calls: R9 shows it beside the over card, so it can never be the one item on air). Pure.
import type { OnAirItem } from "../designs/types";

/** R9: how long the tag shows after the page loads. */
export const MATCH_TAG_ON_LOAD_MS = 6_000;

/** The tag's words: the stage label, else the competition's, upper-cased, then the two side codes. No label at all ⇒
 *  the codes alone. */
export function matchTagText(meta: { competition?: string; stage?: string } | null, shorts: [string, string]): string {
  const label = (meta?.stage?.trim() || meta?.competition?.trim() || "").toUpperCase();
  const sides = `${shorts[0].toUpperCase()} v ${shorts[1].toUpperCase()}`;
  return label === "" ? sides : `${label} · ${sides}`;
}

/** R9: with the over card, the innings card and (groups 1-2, G1) a break card — a period, half-time, set or game break's —
 *  otherwise only in the page's first `MATCH_TAG_ON_LOAD_MS`. A moment, a sponsor or a batter card on air does not raise it. */
export function matchTagVisible(i: { onAir: OnAirItem | null; sinceMountMs: number }): boolean {
  const kind = i.onAir?.kind;
  if (kind === "over-card" || kind === "innings-card" || kind === "break-card") return true;
  return i.sinceMountMs < MATCH_TAG_ON_LOAD_MS;
}
