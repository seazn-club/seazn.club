// Hall TV Task 4: `hexOrNull`, the design's guard in depth on a colour that arrives as DATA (a team colour, a sponsor colour) and is
// painted through an inline style a server render builds by concatenation. A hex passes; anything that could carry a second
// declaration, or is not a colour at all, is null. Every case is counted; zero cases checked is a failure.
import { describe, expect, it } from "vitest";
import { hexOrNull } from "../shared/colour";

describe("hexOrNull", () => {
  it("passes a #rgb or #rrggbb hex colour through unchanged, in either case", () => {
    const ok = ["#fff", "#FFF", "#d9482b", "#D9482B", "#0a0", "#000000"];
    for (const c of ok) expect(hexOrNull(c), c).toBe(c);
    expect(ok.length).toBe(6);
  });

  it("refuses everything else: a second declaration, a function, a keyword, a wrong length, a non-hex digit, empty, null, undefined", () => {
    const bad = [
      "#d9482b;background:url(//evil.example/x)",
      "#fff;--sport-ink:red",
      "red",
      "url(//evil.example/x)",
      "rgb(1,2,3)",
      "#ff",
      "#ffff",
      "#fffff",
      "#fffffff",
      "#ggg",
      "d9482b",
      " #fff",
      "#fff ",
      "",
    ];
    for (const c of bad) expect(hexOrNull(c), JSON.stringify(c)).toBeNull();
    expect(hexOrNull(null)).toBeNull();
    expect(hexOrNull(undefined)).toBeNull();
    expect(bad.length).toBe(14);
  });
});
