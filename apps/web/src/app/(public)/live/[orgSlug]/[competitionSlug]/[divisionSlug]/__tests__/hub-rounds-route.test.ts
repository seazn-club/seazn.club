// #239: `[divisionSlug]/hub-rounds` answers one folded round (`?key=`, as before) or one team's matches from every round
// (`?entrant=`), out of the same cached document, behind the poll's rate limit and with the public cache header.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGED_TEAM, pagedScene } from "@/components/public-site/__tests__/_hub-paged-scene";

const calls = { rate: 0 };
vi.mock("@/server/usecases/public", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/public")>()),
  publicPollRateLimit: async () => void (calls.rate += 1),
  publicCompetitionHub: async () => pagedScene(),
}));
import { PUBLIC_CACHE_CONTROL } from "@/server/usecases/public";
import { GET } from "../hub-rounds/route";

const params = Promise.resolve({ orgSlug: "riverside", competitionSlug: "autumn-cup", divisionSlug: "premier" });
const get = (qs: string) => GET(new Request(`http://x/hub-rounds${qs}`), { params });
const ids = async (res: Response) => ((await res.json()) as { data: { fixtureId: string }[] }).data.map((x) => x.fixtureId);

describe("hub-rounds route", () => {
  beforeEach(() => void (calls.rate = 0));

  it("?entrant= answers 200 with that team's matches from every round, bracket excluded, rate limited and edge cached", async () => {
    const res = await get(`?entrant=${PAGED_TEAM}&at=x`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(await ids(res)).toEqual(Array.from({ length: 15 }, (_, i) => `P${i + 1}-0`));
    expect(calls.rate).toBe(1);
  });

  it("?entrant= of a team with no round matches answers 200 with none", async () => {
    const res = await get("?entrant=pz");
    expect(res.status).toBe(200);
    expect(await ids(res)).toEqual([]);
  });

  it("neither parameter, an empty one, or both: 400", async () => {
    for (const qs of ["", "?entrant=", "?key=", `?key=k&entrant=${PAGED_TEAM}`]) {
      expect((await get(qs)).status, JSON.stringify(qs)).toBe(400);
    }
  });
});
