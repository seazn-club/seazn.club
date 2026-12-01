// T4 review I3 (sponsor airtime; a seam with the overlay plan's T4b): the page's emitter counts the PER-ITEM refusals of a
// 200 (`why[]`), and imports their words by name from the schemas barrel as `OverlayAiringItemRefusalCode`. Those words
// are not the route-level refusal words (`OverlayAiringRefusalCode`: unauthorized, invalid, …) — the two sets are disjoint
// (`invalid` is not `invalid_item`), so a page that read one as the other would refuse every word or count it under the
// wrong name. Pure: the schemas only.
import { describe, expect, it } from "vitest";
import { OverlayAiringItemRefusalCode, OverlayAiringRefusalCode, OverlayAiringsRecorded } from "@/server/api-v1/schemas";

describe("overlay-airing.v1: the per-item refusal words, exported by name (T4 review I3)", () => {
  it("OverlayAiringItemRefusalCode IS the 200's why[] element — every word round-trips through a 200 (counted), and the enum is the same object", () => {
    expect(OverlayAiringItemRefusalCode, "the 200's why[] element is the exported enum itself").toBe(OverlayAiringsRecorded.shape.why.element);
    let checked = 0;
    for (const word of OverlayAiringItemRefusalCode.options) {
      expect(OverlayAiringsRecorded.parse({ written: 0, refused: 1, why: [word] }).why, word).toEqual([word]);
      checked++;
    }
    expect(checked, "anti-vacuity: the writer's nine words and the route's invalid_item").toBe(10);
    expect(OverlayAiringItemRefusalCode.options).toContain("invalid_item");
  });

  it("the per-item words and the route-level words are disjoint: no route word is a why[] word, and no why[] word is a route word (both lists counted)", () => {
    const item = new Set<string>(OverlayAiringItemRefusalCode.options);
    const route = new Set<string>(OverlayAiringRefusalCode.options);
    expect(route.size, "anti-vacuity: the route's words").toBeGreaterThan(0);
    expect(item.size).toBeGreaterThan(0);
    expect([...route].filter((w) => item.has(w)), "a route word read as an item word").toEqual([]);
    for (const word of route) expect(OverlayAiringsRecorded.safeParse({ written: 0, refused: 1, why: [word] }).success, word).toBe(false);
  });
});
