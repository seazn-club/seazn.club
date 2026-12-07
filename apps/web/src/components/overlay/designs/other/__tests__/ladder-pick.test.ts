// Per-sport overlay group 3 H11 follow-up (CI, PR #1367, gallery check 4c): the other design's headline ladder picks a RUNG and, for a credited sentence, whether the last rung must WRAP.
// `pickLadderRung` is the arithmetic (the layout effect in `scenes.tsx` only reads boxes and feeds it); the numbers below are the room and floor the page uses (1200 px, FIT_FLOOR), the widths
// are the ones MEASURED in the face for the Spanish walkover sentences (the gallery's three cut cards: 1229 px at the floor in 1200), never read off the function under test.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIT_FLOOR } from "../../cricket/fit";
import { pickLadderRung } from "../ladder-pick";

const ROOM = 1200;
/** The widths a probe reads at the BASE size: a text's width at the floor is `width * FIT_FLOOR`. `fits` is the base width that lands exactly on the room at the floor. */
const BASE_FITS = ROOM / FIT_FLOOR; // 1600
const widths = (...w: number[]) => (i: number) => w[i]!;

describe("pickLadderRung: the first rung that fits ONE line at the floor, else the last - which wraps only where the headline may and does not fit", () => {
  it("rung 1 fits -> rung 1, nothing else is measured past it", () => {
    const measured: number[] = [];
    const pick = pickLadderRung(2, ROOM, FIT_FLOOR, (i) => (measured.push(i), [BASE_FITS, 2000][i]!), true);
    expect(pick).toEqual({ rung: 0, wrap: false });
    expect(measured, "the rungs are measured in order and the walk stops at the first that fits").toEqual([0]);
  });

  it("rung 1 over, rung 2 fits at the floor -> rung 2, one line (the last rung is not measured for a wrap it does not need)", () => {
    const measured: number[] = [];
    const pick = pickLadderRung(2, ROOM, FIT_FLOOR, (i) => (measured.push(i), [2200, BASE_FITS - 1][i]!), true);
    expect(pick).toEqual({ rung: 1, wrap: false });
    expect(measured, "rung 1, then the last rung once, for the wrap decision").toEqual([0, 1]);
  });

  it("both over at the floor: a wrapping headline takes the last rung and WRAPS (the Spanish walkover: 1229 px at the floor is 1229 / 0.75 at the base) - each rung measured once, in order", () => {
    const base = 1229 / FIT_FLOOR;
    const measured: number[] = [];
    expect(pickLadderRung(2, ROOM, FIT_FLOOR, (i) => (measured.push(i), [2600, base][i]!), true)).toEqual({ rung: 1, wrap: true });
    expect(measured, "the last rung is measured once, for the wrap decision (the layout effect leaves the probe on the rung before it)").toEqual([0, 1]);
  });

  it("the same widths on a headline that may not wrap: the last rung, not wrapped (it ends in the ellipsis, as it did)", () => {
    expect(pickLadderRung(2, ROOM, FIT_FLOOR, widths(2600, 1229 / FIT_FLOOR), false)).toEqual({ rung: 1, wrap: false });
  });

  it("exactly at the floor is a fit (<=), one pixel over wraps: the boundary both ways", () => {
    expect(pickLadderRung(2, ROOM, FIT_FLOOR, widths(2600, BASE_FITS), true)).toEqual({ rung: 1, wrap: false });
    expect(pickLadderRung(2, ROOM, FIT_FLOOR, widths(2600, BASE_FITS + 1), true)).toEqual({ rung: 1, wrap: true });
  });

  it("a ladder of one rung (no short form): that rung, wrapped when it does not fit", () => {
    expect(pickLadderRung(1, ROOM, FIT_FLOOR, widths(BASE_FITS + 1), true)).toEqual({ rung: 0, wrap: true });
    expect(pickLadderRung(1, ROOM, FIT_FLOOR, widths(BASE_FITS), true)).toEqual({ rung: 0, wrap: false });
  });

  it("guards by name: an unlaid-out box or an empty ladder is refused, never read as 'nothing fits'", () => {
    expect(() => pickLadderRung(2, 0, FIT_FLOOR, widths(1, 1), true)).toThrow(/room/);
    expect(() => pickLadderRung(2, Number.NaN, FIT_FLOOR, widths(1, 1), true)).toThrow(/room/);
    expect(() => pickLadderRung(0, ROOM, FIT_FLOOR, widths(), true)).toThrow(/rung/);
  });

  it("a sweep over widths and rooms (counted): a wrap is never answered while an earlier rung fits, and a rung that fits is never wrapped", () => {
    let checked = 0;
    for (const room of [600, 1200]) {
      for (const a of [100, 700, 1599, 1600, 1601, 2400]) {
        for (const b of [100, 700, 1599, 1600, 1601, 2400]) {
          for (const wraps of [true, false]) {
            const w = widths(a, b);
            const pick = pickLadderRung(2, room, FIT_FLOOR, w, wraps);
            const firstFits = a * FIT_FLOOR <= room;
            const lastFits = b * FIT_FLOOR <= room;
            expect(pick.rung, `${room}/${a}/${b}`).toBe(firstFits ? 0 : 1);
            expect(pick.wrap, `${room}/${a}/${b}/${wraps}`).toBe(!firstFits && wraps && !lastFits);
            checked++;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: every combination ran").toBe(2 * 6 * 6 * 2);
  });
});

// The seam the unit above cannot reach: `Ladder` is a stateful child (a layout effect reading boxes), and `apps/web` vitest has no DOM, so the wrap is proved in a real browser (the gallery's check 4c, which reads
// the "other" design's Result cards: no headline cut, rung 1 or 2). What a node test CAN hold is the wiring: the credited sentence's ladder is the one told it may wrap, and the scoreline's is not.
describe("the Result card tells the ladder which headline may wrap", () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../scenes.tsx"), "utf8");
  it("the title ladder passes wraps only for the sentence kind (a scoreline's last rung is its codes: it never wraps), and the tie-break sentence's ladder never does", () => {
    const calls = [...source.matchAll(/<Ladder\b([\s\S]*?)\/>/g)].map((m) => m[1]!);
    expect(calls.length, "anti-vacuity: the Result card draws two ladders").toBe(2);
    const title = calls.find((c) => c.includes('"ot-sc-title"'))!;
    const sentence = calls.find((c) => c.includes('"ot-sc-sentence"'))!;
    expect(title, "the headline ladder").toMatch(/wraps=\{view\.headline\.kind === "text"\}/);
    expect(sentence, "the sentence ladder").not.toMatch(/wraps/);
  });
});
