import { describe, expect, it } from "vitest";
import { inningsNames, inningsScore, lastSuperOver } from "../cricket-super-over";

describe("lastSuperOver", () => {
  it("is null before a super over has an innings", () => {
    expect(lastSuperOver([])).toBeNull();
  });
  it("one super over: number 1 of 1, both innings", () => {
    const last = lastSuperOver([
      { side: "h", runs: 9, wickets: 0 },
      { side: "a", runs: 8, wickets: 0 },
    ]);
    expect(last?.number).toBe(1);
    expect(last?.count).toBe(1);
    expect(last?.innings.map((i) => `${i.side}${inningsScore(i)}`)).toEqual(["h9/0", "a8/0"]);
  });
  it("three super overs: the third decides, never the sum", () => {
    const last = lastSuperOver([
      { side: "a", runs: 9, wickets: 0 }, { side: "h", runs: 9, wickets: 0 },
      { side: "a", runs: 36, wickets: 0 }, { side: "h", runs: 36, wickets: 0 },
      { side: "h", runs: 36, wickets: 0 }, { side: "a", runs: 32, wickets: 0 },
    ]);
    expect(last?.number).toBe(3);
    expect(last?.innings.map((i) => `${i.side}${inningsScore(i)}`)).toEqual(["h36/0", "a32/0"]);
  });
  it("second super over's first half in progress: just that innings", () => {
    const last = lastSuperOver([
      { side: "a", runs: 9, wickets: 0 }, { side: "h", runs: 9, wickets: 0 },
      { side: "a", runs: 14, wickets: 1 },
    ]);
    expect(last?.number).toBe(2);
    expect(last?.innings.map(inningsScore)).toEqual(["14/1"]);
  });
});

// single-sport: only cricket has innings.
describe("inningsNames", () => {
  const main = (number: number) => ({ number, isSuperOver: false });
  const superOver = (number: number) => ({ number, isSuperOver: true });

  it("no innings, no names", () => {
    expect(inningsNames([])).toEqual([]);
  });
  it("an innings of the match goes by its number", () => {
    expect(inningsNames([main(1), main(2)])).toEqual([
      { key: "matchCentre.innings", params: { number: 1 } },
      { key: "matchCentre.innings", params: { number: 2 } },
    ]);
  });
  it("a super over is never the third innings, and needs no number when it is the only one", () => {
    const one = { key: "matchCentre.superOver" };
    expect(inningsNames([main(1), main(2), superOver(3), superOver(4)]).slice(2)).toEqual([one, one]);
    expect(inningsNames([main(1), main(2), superOver(3)]).slice(2), "its second half is still to come").toEqual([one]);
  });
  it("a repeated one is numbered from the first, two innings to each, as the court card counts them", () => {
    const innings = [main(1), main(2), superOver(3), superOver(4), superOver(5)];
    expect(inningsNames(innings).slice(2)).toEqual([1, 1, 2].map((n) => ({ key: "matchCentre.superOverN", params: { n } })));
    expect(lastSuperOver(innings.slice(2).map(() => ({ side: "h", runs: 0, wickets: 0 })))?.number).toBe(2);
  });
});
