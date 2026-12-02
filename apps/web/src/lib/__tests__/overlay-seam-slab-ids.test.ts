// The e2e seam kit names a cricket score slab by `slabIdOf(seq)` / `slabSecondBeatIdOf(seq)` (`e2e/helpers/overlay-slab-ids.ts`).
// The first CI run of the seam walkthroughs matched `/:wicket$/` and found nothing, on TWO hosts: the page's ids are
// `${seq}:ball`, never `:wicket` (R58). So the kit's ids are pinned HERE against the REAL producer - `momentsFor` and the queue's own
// `momentIdOf` - and not against a table typed into the kit: a fixture on both ends proves the fixture.
import { describe, expect, it } from "vitest";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import { momentsFor } from "@/lib/overlay-moments";
import { momentIdOf } from "@/components/overlay/moment-queue";
import { SLAB_FIRST_BEAT_ID, isSlabIdOf, slabIdOf, slabSecondBeatIdOf } from "../../../e2e/helpers/overlay-slab-ids";

const msg = ((key: string) => key) as never;
const SIDES: [string, string] = ["HOM", "AWY"];

const wicket = (seq: number): RecentEvent => ({
  seq,
  type: "cricket.ball",
  at: "",
  payload: { wicketKind: "bowled", person: { name: "H. One", masked: true } },
});
const boundary = (seq: number, runs: 4 | 6): RecentEvent => ({ seq, type: "cricket.ball", at: "", payload: { boundary: runs, runs } });

/** The ids the page's queue holds for the events, in the order the producer raises them. */
const idsOf = (events: RecentEvent[]): { seq: number; id: string }[] =>
  momentsFor("cricket", events, 0, msg, SIDES).map((m) => ({ seq: m.seq, id: momentIdOf(m) }));

describe("the e2e kit's slab ids are the real producer's", () => {
  it("a wicket raises its first beat and its `.bis` beat on `${seq}:ball`, not on `:wicket`", () => {
    const ids = idsOf([wicket(6)]);
    expect(ids.length, "anti-vacuity: the wicket raised moments").toBeGreaterThan(0);
    expect(ids.map((i) => i.id)).toEqual([slabIdOf(6), slabSecondBeatIdOf(6)]);
    expect(ids.some((i) => /:wicket/.test(i.id)), "NEGATIVE: the kit's old `:wicket` shape is not any id the producer writes").toBe(false);
  });

  it("a four and a six share the slot, and the kit tells events apart by their seq", () => {
    const four = idsOf([boundary(9, 4)]);
    const six = idsOf([boundary(12, 6)]);
    expect(four.map((i) => i.id)).toEqual([slabIdOf(9), slabSecondBeatIdOf(9)]);
    expect(six.map((i) => i.id)).toEqual([slabIdOf(12), slabSecondBeatIdOf(12)]);
    const both = idsOf([boundary(9, 4), wicket(6)]);
    expect(both.length, "anti-vacuity: both events raised their beats").toBe(4);
    // Over 0's four must not stand in for a later wicket: the same slot, told apart by seq alone.
    expect(both.filter((i) => isSlabIdOf(6)(i.id)).map((i) => i.seq)).toEqual([6, 6]);
    expect(both.filter((i) => isSlabIdOf(9)(i.id)).map((i) => i.seq)).toEqual([9, 9]);
  });

  it("the first-beat pattern matches each event's first beat and never a `.bis`", () => {
    const ids = idsOf([wicket(6), boundary(9, 4)]).map((i) => i.id);
    expect(ids.filter((id) => SLAB_FIRST_BEAT_ID.test(id))).toEqual([slabIdOf(6), slabIdOf(9)]);
    expect(ids.filter((id) => !SLAB_FIRST_BEAT_ID.test(id))).toEqual([slabSecondBeatIdOf(6), slabSecondBeatIdOf(9)]);
  });
});
