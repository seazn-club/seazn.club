import { describe, expect, it } from "vitest";
import { isoInstant } from "../iso-instant";

describe("isoInstant", () => {
  it("takes a date and time with or without seconds, and refuses text that is not one", () => {
    const anyOffset = isoInstant({ offset: true });
    expect(anyOffset.safeParse("2026-12-23T10:00+01:00").success).toBe(true);
    expect(anyOffset.safeParse("2026-12-23T10:00:30+01:00").success).toBe(true);
    expect(anyOffset.safeParse("next Tuesday").success).toBe(false);

    const utcOnly = isoInstant({ error: "Give a UTC time" });
    expect(utcOnly.safeParse("2026-12-23T10:00Z").success).toBe(true);
    expect(utcOnly.safeParse("2026-12-23T10:00:30Z").success).toBe(true);
    expect(utcOnly.safeParse("2026-12-23T10:00+01:00").error?.issues[0]?.message).toBe("Give a UTC time");
  });
});
