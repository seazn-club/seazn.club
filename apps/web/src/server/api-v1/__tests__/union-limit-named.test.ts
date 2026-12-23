import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { CreateEntrants, CreateStages, PatchTvLink, ReplaceStages } from "@/server/api-v1/schemas";

// Only the shape of these four bodies matters here, so one sport-free value of each is enough.
const ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const stages = (n: number) => Array.from({ length: n }, (_, i) => ({ seq: i + 1, kind: "league", name: "League" }));
const entrant = { kind: "team", display_name: "Harlow" };

describe("a list over its limit, in a body that takes one of several shapes", () => {
  it("is refused with the limit named, and before any element is read", () => {
    const doors: { label: string; schema: ZodType; body: (n: number) => { list: unknown[]; body: unknown }; max: number; path: string[] }[] = [
      { label: "POST stages", schema: CreateStages, max: 20, path: [], body: (n) => { const list = stages(n); return { list, body: list }; } },
      { label: "PUT stages", schema: ReplaceStages, max: 20, path: [], body: (n) => { const list = stages(n); return { list, body: list }; } },
      { label: "POST entrants", schema: CreateEntrants, max: 500, path: [], body: (n) => { const list = Array.from({ length: n }, () => entrant); return { list, body: list }; } },
      { label: "POST one entrant's members", schema: CreateEntrants, max: 40, path: ["members"], body: (n) => { const list = Array.from({ length: n }, () => ({ person_id: ID })); return { list, body: { ...entrant, members: list } }; } },
      { label: "PATCH a slideshow's divisions", schema: PatchTvLink, max: 200, path: ["division_ids"], body: (n) => { const list = Array.from({ length: n }, () => ID); return { list, body: { division_ids: list } }; } },
    ];
    for (const { label, schema, body, max, path } of doors) {
      expect(schema.safeParse(body(max).body).success, `${label}: a list at the limit is taken`).toBe(true);
      const over = body(max + 1);
      let reads = 0;
      const first = over.list[0];
      Object.defineProperty(over.list, 0, { get: () => { reads++; return first; } });
      const answer = schema.safeParse(over.body);
      expect(answer.error?.issues, label).toEqual([expect.objectContaining({ code: "too_big", origin: "array", maximum: max, path })]);
      expect(reads, `${label}: the size guard (zod 4.6.6, memory exhaustion) stops before the elements`).toBe(0);
    }
  });
});
