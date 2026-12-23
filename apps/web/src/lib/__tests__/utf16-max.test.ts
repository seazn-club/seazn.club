import { describe, expect, it } from "vitest";
import { z } from "zod";
import { utf16Max } from "@/lib/utf16-max";
import { CreateQuickMatch } from "@/server/api-v1/schemas";

const SHUTTLE = String.fromCodePoint(0x1f3f8); // one emoji, two UTF-16 units

describe("utf16Max", () => {
  it("counts an emoji as two, and refuses in zod's own words", () => {
    const name = utf16Max(z.string(), 60);
    expect(name.safeParse(SHUTTLE.repeat(30)).success).toBe(true);
    const plain = name.safeParse("x".repeat(61)).error?.issues;
    expect(plain).toEqual([expect.objectContaining({ code: "too_big", maximum: 60, message: "Too big: expected string to have <=60 characters" })]);
    // One past the limit in emoji, and one past it in code points too: the same single issue.
    expect(name.safeParse(SHUTTLE.repeat(31)).error?.issues).toEqual(plain);
    expect(name.safeParse(SHUTTLE.repeat(61)).error?.issues).toEqual(plain);
    expect(z.toJSONSchema(name)).toMatchObject({ type: "string", maxLength: 60 });
  });

  it("holds a quick match's names to it (their own tests need a database)", () => {
    // Any sport: the schema reads the names alike.
    const body = (name: string, side: string) =>
      ({ name, sport_key: "badminton", variant_key: "bwf", kind: "individual", format: "league", sides: [side, "Cy"] });
    expect(CreateQuickMatch.safeParse(body(SHUTTLE.repeat(40), SHUTTLE.repeat(30))).success).toBe(true);
    expect(CreateQuickMatch.safeParse(body(SHUTTLE.repeat(41), "Bea")).error?.issues).toMatchObject([{ code: "too_big", maximum: 80, path: ["name"] }]);
    expect(CreateQuickMatch.safeParse(body("Friday", SHUTTLE.repeat(31))).error?.issues).toMatchObject([{ code: "too_big", maximum: 60, path: ["sides", 0] }]);
  });
});
