// `streamCostsFor` — what each destination costs for ONE competition (PR 4 D3). The read is one `hasFeature("streaming.own_channel_free")`
// scoped to the competition (a live Event Pass answers it, the plan alone never does), and the cells come from `streamCostTable`.
// The expected cells are design §6's: own channels free with a pass, Seazn and everything without a pass one credit.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/entitlements", () => ({ hasFeature: vi.fn(async () => true) }));

import { hasFeature } from "@/lib/entitlements";
import { streamCostsFor } from "../stream-costs";

beforeEach(() => {
  vi.mocked(hasFeature).mockReset().mockResolvedValue(true);
});

describe("streamCostsFor", () => {
  it("asks for the org and THIS competition, once - an org-wide answer would deny a pass holder the competition it paid for", async () => {
    await streamCostsFor("org-1", "comp-9");
    expect(vi.mocked(hasFeature).mock.calls).toEqual([["org-1", "streaming.own_channel_free", "comp-9"]]);
  });

  it("a pass: the own channels are free, Seazn is not; no pass: all six cost one credit (both sides, so neither is the default)", async () => {
    const withPass = await streamCostsFor("org-1", "comp-1");
    vi.mocked(hasFeature).mockResolvedValue(false);
    const without = await streamCostsFor("org-1", "comp-1");
    const kinds = ["youtube", "facebook", "twitch", "kick", "custom_rtmp", "seazn"] as const;
    expect(kinds.map((k) => withPass.passthrough[k].credits)).toEqual([0, 0, 0, 0, 0, 1]);
    expect(kinds.map((k) => without.passthrough[k].credits)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
