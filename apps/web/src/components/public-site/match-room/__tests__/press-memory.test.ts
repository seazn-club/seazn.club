// "I pressed in time", kept across a reload of this tab (press-memory.ts): what is given back, and what never is.
import { beforeEach, describe, expect, it } from "vitest";
import { recallPress, rememberPress } from "../press-memory";

const READY_BY = Date.parse("2026-12-22T19:05:00.000Z");
const PRESS = { gameNo: 2, you: "black" as const, at: READY_BY - 30_000 };
let kept: Map<string, string>;
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };

describe("the press, remembered for a reload", () => {
  beforeEach(() => {
    kept = new Map();
  });

  it("is given back for the same match, the same game and the same player, and for nobody else", () => {
    rememberPress("f1", PRESS, () => storage);
    expect(recallPress("f1", () => storage)).toEqual(PRESS);
    expect(recallPress("f2", () => storage), "another match").toBeNull();
    // The game and the colour are the caller's to compare: two players' links can be opened one after the other in one tab.
    rememberPress("f1", { ...PRESS, gameNo: 3, you: "white" }, () => storage);
    expect(recallPress("f1", () => storage), "the last one is the one").toEqual({ ...PRESS, gameNo: 3, you: "white" });
  });

  it("nothing usable in the storage is nothing remembered", () => {
    const junk = ["", "null", "7", "{", "{}", '{"gameNo":2}', '{"gameNo":"2","you":"black","at":1}', '{"gameNo":2,"you":"red","at":1}', '{"gameNo":2,"you":"black","at":null}'];
    for (const raw of junk) {
      kept.set("seazn:match-room:press:f1", raw);
      expect(recallPress("f1", () => storage), raw).toBeNull();
    }
    expect(junk.length).toBe(9);
  });

  it("a browser that refuses storage costs the memory and nothing else", () => {
    const refused = () => {
      throw new Error("SecurityError");
    };
    expect(() => rememberPress("f1", PRESS, refused)).not.toThrow();
    expect(recallPress("f1", refused)).toBeNull();
    expect(() => rememberPress("f1", PRESS, () => ({ ...storage, setItem: refused }))).not.toThrow();
    expect(recallPress("f1", () => null)).toBeNull();
  });
});
