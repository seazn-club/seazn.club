// G4 T1 (#266 seam) — the console's `post()` joined to the REAL `apiV1`: only `fetch` is doubled. T3 proved `apiV1`'s
// `retryTransient` and the server's 503 on their own; this proves the one call site that opts in actually does, with the key
// the retry depends on (an opt-in nothing sends is the inert seam this repo has shipped six times). A blip is answered by
// the same keyed write, sent again; a server that stays down ends in `net.savingFailed`, not in the console's bare "Failed".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { FixtureConsole } from "@/components/v2/fixture-console";
import type { SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const en = (key: MessageKey) => tRuntime(messages, key);
const generic = builtinModules.find((m) => m.key === "generic")!;
const CFG = generic.configSchema.parse(Object.values(generic.variants)[0] ?? {});
const sport: SportInfo = { key: "generic", config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const HOME: SideInfo = { id: "home-1", name: "Riverside FC", members: [], lineup: [] };
const AWAY: SideInfo = { id: "away-1", name: "Summit Athletic", members: [], lineup: [] };
const LINEUPS = defaultLineupPair(generic.positions);
const START = makeEnvelope(1, { type: "core.start", payload: {} });
const OUTCOME = { kind: "award", winner: HOME.id, loser: AWAY.id, reason: "walkover" };

const props = {
  fixture: { id: "f1", status: "scheduled", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
  sport,
  home: HOME,
  away: AWAY,
  initialState: { status: "scheduled", last_seq: 0, summary: null, state: null, outcome: null },
  initialEvents: [],
  canEdit: true,
  canOrganise: true,
  stageKind: null,
  viewerPlan: "community" as const,
  initialPanel: "actions" as const,
  scorePadV2: {
    moduleVersion: generic.version,
    resolvedConfig: CFG,
    initialEvents: [],
    entitlements: {},
    stageKind: null,
    identity: { recordedBy: "user-1", deviceLinkId: null },
  },
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const busy = () => json(503, { ok: false, error: { code: "TEMPORARILY_UNAVAILABLE", message: "Server busy" } }, { "Retry-After": "0" });

/** A server whose `/events` POST answers `post(n)` for its n-th attempt (1-based) and whose reads answer the walkover. */
function serve(post: (attempt: number) => Response) {
  let attempts = 0;
  const bodies: { idempotency_key: string; type: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        bodies.push(JSON.parse(String(init.body)));
        return post(++attempts);
      }
      if (url.includes("/events")) return json(200, { ok: true, data: [{ id: START.id, seq: 1, type: "core.start", payload: {}, recorded_at: "2026-10-09T10:00:00Z", voids_event_id: null }] });
      return json(200, { ok: true, data: { status: "forfeited", last_seq: 1, summary: null, state: foldMatch(generic, CFG, LINEUPS, [START]), outcome: OUTCOME } });
    }),
  );
  return { bodies };
}
const ACK = { seq: 1, state_summary: null, outcome: OUTCOME, status: "forfeited", event_id: START.id, rules_version: 1 };

const byTestid = (tree: ReactElement[], testid: string) => tree.filter((e) => propsOf(e)["data-testid"] === testid);
const chipWord = (tree: ReactElement[]) =>
  textOf(tree.find((e) => e.type === "span" && String(propsOf(e).className ?? "").split(/\s+/u).includes("badge"))!);

function openForfeit() {
  const island = renderIsland(FixtureConsole, props);
  (propsOf(byTestid(island.tree(), "score-forfeit")[0]!).onClick as () => void)();
  const dialog = island.tree().find((e) => typeof e.type === "function" && propsOf(e).model !== undefined && propsOf(e).forfeit !== undefined)!;
  return { island, forfeit: propsOf(dialog).forfeit as (p: unknown) => Promise<{ ok: boolean; message?: string }> };
}

beforeEach(() => {
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, activeElement: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("G4 #266: the console's write rides out a blip through the real apiV1", () => {
  it("a 503 then a 200: the SAME keyed write is sent again, lands once, and the chip follows the match", async () => {
    const { bodies } = serve((attempt) => (attempt === 1 ? busy() : json(201, { ok: true, data: ACK })));
    const { island, forfeit } = openForfeit();

    expect(await forfeit({ by: AWAY.id, reason: "walkover" })).toEqual({ ok: true });

    expect(bodies.map((b) => b.type), "one write, sent twice: the blip and its retry").toEqual(["core.forfeit", "core.forfeit"]);
    expect(bodies[0]!.idempotency_key, "a key at all").toMatch(/\S/u);
    expect(bodies[1]!.idempotency_key, "the retry carries the key of the first try, so a write that landed is not applied twice").toBe(bodies[0]!.idempotency_key);
    expect(chipWord(island.tree())).toBe(en("score.status.forfeited"));
  });

  it("a server that stays down: the write is tried four times, then the console says it could not save — in the right words", async () => {
    const { bodies } = serve(() => busy());
    const { island, forfeit } = openForfeit();

    const r = await forfeit({ by: AWAY.id, reason: "walkover" });

    expect(bodies, "the first try and three retries").toHaveLength(4);
    expect(new Set(bodies.map((b) => b.idempotency_key)).size, "one key for all four").toBe(1);
    expect(r).toEqual({ ok: false, message: en("net.savingFailed") });
    expect(chipWord(island.tree()), "nothing landed: the chip does not move").toBe(en("score.status.scheduled"));
  });
});
