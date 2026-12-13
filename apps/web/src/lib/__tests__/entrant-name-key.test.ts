// BUG 6: what counts as "the same name", and how a refusal is read back.
import { describe, expect, it } from "vitest";
import { ApiV1Error } from "@/lib/client-v1";
import { asDuplicateName, duplicateNameFrom, entrantNameKey, isDuplicateName } from "@/lib/entrant-name-key";
import { holderOf } from "@/server/usecases/entrant-name";

describe("entrantNameKey", () => {
  it("ignores case, outer spaces, runs of spaces and how an accent is encoded", () => {
    expect(entrantNameKey("  Gold \t  STARS ")).toBe("gold stars");
    expect(entrantNameKey("José")).toBe(entrantNameKey("José"));
    expect(entrantNameKey("Gold Stars")).not.toBe(entrantNameKey("GoldStars"));
  });

  it("gives nothing, blank and whitespace no key, and no key matches nothing", () => {
    for (const blank of [null, undefined, "", "   "]) expect(entrantNameKey(blank), JSON.stringify(blank)).toBe("");
    const field = [{ id: "a", team_id: null, display_name: "   " }];
    expect(holderOf(field, "  ")).toBeNull();
    expect(holderOf([], "Gold Stars")).toBeNull();
  });

  it("leaves out the same team, and only it", () => {
    const field = [{ id: "a", team_id: "t1", display_name: "Gold Stars" }];
    expect(holderOf(field, "gold stars")?.id).toBe("a");
    expect(holderOf(field, "gold stars", { teamId: "t1" })).toBeNull();
    expect(holderOf(field, "gold stars", { teamId: "t2" })?.id).toBe("a");
    // No team on either side is not "the same team".
    expect(holderOf([{ id: "a", team_id: null, display_name: "Gold Stars" }], "Gold Stars", { teamId: null })?.id).toBe("a");
  });
});

describe("reading the refusal back", () => {
  const refusal = new ApiV1Error("taken", 409, "DUPLICATE_ENTRANT_NAME", { name: "Gold Stars" });

  it("answers the name for this code only", () => {
    expect(duplicateNameFrom(refusal)).toBe("Gold Stars");
    expect(asDuplicateName(refusal)).toEqual({ duplicateName: "Gold Stars" });
    expect(isDuplicateName(asDuplicateName(refusal))).toBe(true);
    for (const other of [null, undefined, new Error("x"), new ApiV1Error("x", 409, "CONFLICT", { name: "Gold Stars" })]) {
      expect(duplicateNameFrom(other)).toBeNull();
    }
    expect(duplicateNameFrom(new ApiV1Error("x", 409, "DUPLICATE_ENTRANT_NAME", {}))).toBeNull();
  });

  it("rethrows everything else, and reads no plain reply as a refusal", () => {
    const other = new Error("offline");
    expect(() => asDuplicateName(other)).toThrow(other);
    for (const reply of [undefined, null, [], { roster_keys_dropped: 1 }]) expect(isDuplicateName(reply)).toBe(false);
  });
});
