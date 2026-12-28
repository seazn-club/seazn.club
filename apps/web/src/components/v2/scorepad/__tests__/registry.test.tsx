// S12/#421 W10 originally, now the post-lane-demolition survivors (R7): the
// SINGLE registry both real entry points consult, and the wire/lineup/person
// builders both page loaders share. The drift guard this file used to carry
// over registry.tsx's `resolveScorePad`/`RESOLUTION_KIND`/`NO_V2_SKIN_SPORTS`
// table is gone along with the table itself — R7 demolished the legacy v2
// pad lane once carrom (the last sport) converted to v3, so `RESOLUTION_KIND`
// had no "skin" rows left and `resolveScorePad` had no callers left to prove
// consistent. See registry.tsx's own header for the full record.
import { describe, expect, it, vi } from "vitest";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import type { SideInfo } from "@/components/v2/fixture-console";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { ScorePad, lineupPairFrom, personNamesFrom } from "../registry";
import { eventOutToEnvelope } from "../wire";
import { foldClient } from "../module-client";
import { PadHostV3 } from "../v3/pad-host";
import { PadLineupLinkContext } from "../v3/no-roster-link";
import type { SkinDefV3 } from "../v3/types";

// The pad is always the child of the lineup-link provider (registry.tsx: a root whose type followed the console's
// handler remounted the pad mid-match). Reading the host's props means stepping through that root, and asserting it is
// the provider, so a root that is neither fails here rather than reading the provider's props as the host's.
function hostOf(root: { type?: unknown; props?: unknown } | undefined): { type?: unknown; props?: Record<string, unknown> } {
  expect(root?.type, "the root is the lineup-link provider").toBe(PadLineupLinkContext.Provider);
  return (root?.props as { children: { type?: unknown; props?: Record<string, unknown> } }).children;
}

describe("eventOutToEnvelope", () => {
  it("maps snake_case wire fields to the engine's camelCase EventEnvelope", () => {
    const env = eventOutToEnvelope("fx-1", {
      id: "e-1",
      seq: 3,
      type: "core.start",
      payload: { a: 1 },
      recorded_at: "2026-08-13T00:00:00.000Z",
      recorded_by: "user-1",
      voids_event_id: null,
    });
    expect(env).toEqual({
      id: "e-1",
      fixtureId: "fx-1",
      seq: 3,
      type: "core.start",
      payload: { a: 1 },
      recordedAt: "2026-08-13T00:00:00.000Z",
      recordedBy: "user-1",
    });
    expect(env).not.toHaveProperty("voids"); // absent, not `voids: undefined`
  });

  it("maps a non-null voids_event_id to the envelope's own `voids` field", () => {
    const env = eventOutToEnvelope("fx-1", {
      id: "e-2",
      seq: 4,
      type: "core.void",
      payload: {},
      recorded_at: "2026-08-13T00:00:01.000Z",
      recorded_by: "user-1",
      voids_event_id: "e-1",
    });
    expect(env.voids).toBe("e-1");
  });

  it("recorded_by: null passes through as null, never coerced to undefined or a string", () => {
    const env = eventOutToEnvelope("fx-1", {
      id: "e-3",
      seq: 1,
      type: "core.start",
      payload: {},
      recorded_at: "2026-08-13T00:00:00.000Z",
      recorded_by: null,
      voids_event_id: null,
    });
    expect(env.recordedBy).toBeNull();
  });
});

describe("lineupPairFrom", () => {
  it("builds entrantId + slots from the two sides' wire lineups, dropping empty roles", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p1", full_name: "Alice", squad_number: 7, slot: "starting", position_key: "GK", order_no: 1, roles: ["captain"] },
      ],
    };
    const away: SideInfo = { id: "ent-a", name: "Away", members: [], lineup: [] };
    const pair = lineupPairFrom(home, away);
    // `squadNumber: 7` — R8 sweep, WS-SQ. This assertion previously omitted it
    // while the fixture above declared `squad_number: 7`, and passed: it had
    // frozen the inert seam (`toLineupSlot` silently dropping the field) as its
    // own expected value, which is why an exhaustive `toEqual` right here never
    // raised the alarm. Corrected, not relaxed — the whole point of `toEqual`
    // over `toMatchObject` on this builder is that a field going missing fails.
    expect(pair.home).toEqual({
      entrantId: "ent-h",
      slots: [{ personId: "p1", slot: "starting", orderNo: 1, positionKey: "GK", roles: ["captain"], squadNumber: 7 }],
    });
    expect(pair.away).toEqual({ entrantId: "ent-a", slots: [] });
  });

  it("a slot with no roles carries no `roles` key at all (not an empty array)", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [{ person_id: "p1", full_name: "Alice", slot: "starting", position_key: null, order_no: 1, roles: [] }],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]).not.toHaveProperty("roles");
    expect(pair.home.slots[0]).not.toHaveProperty("positionKey");
  });

  it("falls back to append-order index when order_no is null — the SAME fallback server-side buildLineup uses", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p1", full_name: "A", slot: "starting", position_key: null, order_no: null, roles: [] },
        { person_id: "p2", full_name: "B", slot: "starting", position_key: null, order_no: null, roles: [] },
      ],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots.map((s) => s.orderNo)).toEqual([1, 2]);
  });

  it("a real, explicit order_no wins over the append-order fallback", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [{ person_id: "p1", full_name: "A", slot: "bench", position_key: null, order_no: 9, roles: [] }],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]!.orderNo).toBe(9);
  });
});

describe("personNamesFrom", () => {
  it("maps person_id -> full_name from both sides' members", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      lineup: [],
      members: [{ person_id: "p1", full_name: "Alice", squad_number: null, default_position_key: null, is_captain: false, roles: [] }],
    };
    const away: SideInfo = {
      id: "ent-a",
      name: "Away",
      lineup: [],
      members: [{ person_id: "p2", full_name: "Bob", squad_number: null, default_position_key: null, is_captain: false, roles: [] }],
    };
    expect(personNamesFrom(home, away)).toEqual({ p1: "Alice", p2: "Bob" });
  });

  it("no members on either side -> an empty map, never a crash", () => {
    const empty: SideInfo = { id: "ent-h", name: "Home", lineup: [], members: [] };
    expect(personNamesFrom(empty, { ...empty, id: "ent-a" })).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// S12/#421 pass B — Fix 2: `role` (player/coach/staff, S3/#426 ruling) never
// reached `toLineupSlot`'s wire shape, per registry.tsx's own (now corrected)
// comment, so `LineupSlot.role` defaulted to "player" for every client-side
// slot regardless of what was actually recorded. The DB already carries the
// real column, and `server/usecases/fixtures.ts`'s `readLineup` SQL already
// selects it — the gap was purely `LineupSlotIn` (fixture-console.tsx) never
// declaring the field, so `toLineupSlot` had nothing typed to read even
// though the runtime row already carried it.
// ---------------------------------------------------------------------------
describe("lineupPairFrom: role reaches the client LineupSlot (S12/#421 pass B, Fix 2)", () => {
  it("carries a non-player role through to the built LineupSlot", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p-coach", full_name: "Coach One", slot: "starting", position_key: null, order_no: 1, roles: [], role: "coach" },
      ],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]).toMatchObject({ personId: "p-coach", role: "coach" });
  });

  it("a player role (or an absent role) carries no `role` key at all -- mirrors server/engine-db/lineups.ts's own buildLineup convention", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p1", full_name: "A", slot: "starting", position_key: null, order_no: 1, roles: [], role: "player" },
        { person_id: "p2", full_name: "B", slot: "starting", position_key: null, order_no: 2, roles: [] },
      ],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]).not.toHaveProperty("role");
    expect(pair.home.slots[1]).not.toHaveProperty("role");
  });

  it("end-to-end: a coach-role lineup slot is excluded from football's onPitch/bench pool once the client engine folds it (the picker-pool bug this fix closes)", () => {
    const footballModule = (builtinModules as readonly AnySportModule[]).find((m) => m.key === "football")!;
    const cfg = footballModule.configSchema.parse({});
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p-player-1", full_name: "Player One", slot: "starting", position_key: "GK", order_no: 1, roles: [], role: "player" },
        { person_id: "p-coach-1", full_name: "Coach One", slot: "starting", position_key: null, order_no: 2, roles: [], role: "coach" },
      ],
    };
    const away: SideInfo = { id: "ent-a", name: "Away", members: [], lineup: [] };
    const lineups = lineupPairFrom(home, away);

    const state = foldClient(footballModule, cfg, lineups, [makeEnvelope(0, { type: "core.start", payload: {} })]) as {
      squads: { home: { onPitch: readonly string[]; bench: readonly string[] } };
    };
    expect(state.squads.home.onPitch).toContain("p-player-1");
    expect(state.squads.home.onPitch).not.toContain("p-coach-1");
    expect(state.squads.home.bench).not.toContain("p-coach-1");
  });
});

// ---------------------------------------------------------------------------
// S12/#421 pass D — `pairOrder` (doubles serve order, S3/#426's engine
// LineupSlot field) reaches the client LineupSlot. Was previously omitted on
// purpose (this file's own prior comment: "no DB column at all today ...
// carrying it through this function would be a dead, always-undefined
// field"). V361 adds the column, `fixtures.ts` carries it through
// readLineup/putLineup, and the editor gained a control for it — this test
// mirrors the role tests immediately above exactly, one field over.
// ---------------------------------------------------------------------------
describe("lineupPairFrom: pairOrder reaches the client LineupSlot (S12/#421 pass D)", () => {
  it("carries a pairOrder value through to the built LineupSlot", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p1", full_name: "Alice", slot: "starting", position_key: null, order_no: 1, roles: [], pair_order: 1 },
        { person_id: "p2", full_name: "Bob", slot: "starting", position_key: null, order_no: 2, roles: [], pair_order: 2 },
      ],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]).toMatchObject({ personId: "p1", pairOrder: 1 });
    expect(pair.home.slots[1]).toMatchObject({ personId: "p2", pairOrder: 2 });
  });

  it("an absent or null pair_order carries no pairOrder key at all", () => {
    const home: SideInfo = {
      id: "ent-h",
      name: "Home",
      members: [],
      lineup: [
        { person_id: "p1", full_name: "Alice", slot: "starting", position_key: null, order_no: 1, roles: [] },
        { person_id: "p2", full_name: "Bob", slot: "starting", position_key: null, order_no: 2, roles: [], pair_order: null },
      ],
    };
    const pair = lineupPairFrom(home, { id: "ent-a", name: "Away", members: [], lineup: [] });
    expect(pair.home.slots[0]).not.toHaveProperty("pairOrder");
    expect(pair.home.slots[1]).not.toHaveProperty("pairOrder");
  });
});

// R2/task B — registry.tsx:280 used to throw a deliberate, loud failure for
// any sport resolved to the v3 lane ("no v3 renderer is wired yet"); this
// wave replaces it with the real branch. `V3_SKINS` (v3/registry.ts) stays
// EMPTY through the end of THIS wave (do-not-touch — cricket's own
// conversion is a later task), so there is no REAL sport this file can
// exercise the branch through without mutating that registry. Mocking
// `resolvePad` for a single sportKey proves the ROUTING decision itself
// (mutation-relevant: forgetting to thread the resolved `skin` through to
// `<PadHostV3/>` changes this test's outcome) — `PadHostV3`'s own body
// never runs here (renderIsland invokes `ScorePad` ONE level deep, per
// _hook-harness.tsx's own doc; `<PadHostV3 .../>` below is only ever a
// REACT ELEMENT this test inspects, never called), which is exactly the
// intended split: the shell is e2e's job, the routing decision is this
// file's.
const FAKE_V3_SKIN: SkinDefV3 = {
  key: "generic",
  tapModel: "S",
  scorebug: () => ({
    context: "",
    phase: "live",
    halves: [
      { who: [{ name: "H" }], big: "0" },
      { who: [{ name: "A" }], big: "0" },
    ],
    strip: [],
  }),
  tiles: () => [],
  dock: () => null,
};

vi.mock("../v3/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../v3/registry")>();
  return {
    ...actual,
    // R2/task E: resolvePad now takes a live translator too (v3/registry.ts's
    // own header explains why) — this fake sportKey never reaches a real
    // skin's own string-building, so a no-op stand-in is fine either way.
    resolvePad: (key: string, t: (k: string) => string) => {
      if (key === "generic") return FAKE_V3_SKIN;
      return actual.resolvePad(key, t);
    },
  };
});

describe("ScorePad — the v3 lane renders PadHostV3 with the resolved skin (R2/task B)", () => {
  // Names that differ from any side-label fallback, so a dropped `entrantNames` cannot pass (fix round 1, I2).
  const home: SideInfo = { id: "ent-h", name: "Riverside Chess Club", lineup: [], members: [] };
  const away: SideInfo = { id: "ent-a", name: "Summit Knights", lineup: [], members: [] };
  const genericConfig = { resultMode: "win_loss", allowDraws: false, points: { w: 3, d: 1, l: 0 }, progressScore: false };

  it("a sportKey resolvePad reports as v3 renders PadHostV3 with the resolved skin", () => {
    const onRulesChanged = () => {};
    const onStateChange = () => {};
    const island = renderIsland(ScorePad, {
      fixtureId: "fx-1",
      divisionId: "div-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "session" as const },
      identity: { recordedBy: "user-1", deviceLinkId: null },
      entitlements: {},
      stageKind: "knockout",
      rulesVersion: 4,
      onRulesChanged,
      onStateChange,
      canOrganise: false,
    });
    const output = hostOf(island.tree()[0]);
    expect(output?.type).toBe(PadHostV3);
    // W2a Task 12 (addendum 4, the inert seam): the stage kind and the organiser flag reach the host verbatim — a
    // value that differs from either default, so a dropped prop cannot pass.
    expect((output?.props as { stageKind?: unknown }).stageKind).toBe("knockout");
    expect((output?.props as { canOrganise?: unknown }).canOrganise).toBe(false);
    // W2c Task 15 (X-SR-7): the rules version reaches the host verbatim — a dropped prop would send no version at all.
    expect((output?.props as { rulesVersion?: unknown }).rulesVersion).toBe(4);
    // …and the device chrome's hook onto the pad's reload, by identity (the chrome's own writes follow it).
    expect((output?.props as { onRulesChanged?: unknown }).onRulesChanged).toBe(onRulesChanged);
    // Fix round 1 (I2): each side's ENTRANT name reaches the host keyed by side, for the tie-break's "who advances".
    expect((output?.props as { entrantNames?: unknown }).entrantNames).toEqual({ home: "Riverside Chess Club", away: "Summit Knights" });
    expect((output?.props as { skin?: unknown }).skin).toBe(FAKE_V3_SKIN);
    expect((output?.props as { fixtureId?: unknown }).fixtureId).toBe("fx-1");
    // P2 #15/#197: the division reaches the host, which opens a match at the division's latest band pick.
    expect((output?.props as { divisionId?: unknown }).divisionId).toBe("div-1");
    // P2 #194: the pad's own fold reaches the console's header through the host's onStateChange, by identity.
    expect((output?.props as { onStateChange?: unknown }).onStateChange).toBe(onStateChange);
    expect((output?.props as { queueDbName?: unknown }).queueDbName).toBe("scorepad-fx-1");
    // Hall TV task 10 re-review: no prop, no scan.
    expect((output?.props as { screenScan?: unknown }).screenScan).toBeUndefined();
  });

  // P0 (staging match #1): the console hands the pad a way to open its Lineup panel and the pad's "No roster available
  // yet." sentences draw a button for it (v3/no-roster-link.tsx). The seam, by identity: the provider carries the
  // console's own handler and the label in the reader's words; the host is still the same element inside it. With no
  // handler (a device link's pad) the provider is STILL the root and carries null: the root's type must not depend on the
  // handler, because the console's handler comes and goes mid-match (see the next test) and a root that changes type is
  // a remount of the whole pad.
  it("onOpenLineup reaches the lineup link's context by identity, wording included; without it the provider carries null", () => {
    const baseProps = {
      fixtureId: "fx-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "session" as const },
      identity: { recordedBy: "user-1", deviceLinkId: null },
      entitlements: {},
      stageKind: null,
      rulesVersion: 1,
      canOrganise: true,
    };
    const onOpenLineup = () => {};
    const [wrapped] = renderIsland(ScorePad, { ...baseProps, onOpenLineup }).tree();
    expect(wrapped?.type).toBe(PadLineupLinkContext.Provider);
    const value = (wrapped?.props as { value?: { label?: unknown; onOpen?: unknown } }).value;
    expect(value?.onOpen).toBe(onOpenLineup);
    expect(value?.label).toBe("Open lineup");
    const inner = (wrapped?.props as { children?: { type?: unknown; props?: { fixtureId?: unknown } } }).children;
    expect(inner?.type, "the pad host sits inside the provider").toBe(PadHostV3);
    expect(inner?.props?.fixtureId).toBe("fx-1");

    const [bare] = renderIsland(ScorePad, baseProps).tree();
    expect(bare?.type, "no handler: the same provider, so the root is the same").toBe(PadLineupLinkContext.Provider);
    expect((bare?.props as { value?: unknown }).value, "no handler: the link is null, so no button is drawn").toBeNull();
    const bareInner = (bare?.props as { children?: { type?: unknown } }).children;
    expect(bareInner?.type).toBe(PadHostV3);
  });

  // P0 review (important 1): `onOpenLineup` is not a constant. The console offers it only while a side's lineup can
  // still be saved (fixture-console.tsx `padCanOpenLineup`), and that flips off at the first scored event of a match
  // that had no lineup. A root whose TYPE followed the handler made that flip an unmount + mount of the whole pad
  // mid-match: `usePadPipeline`'s held tap, a half-made choice and the context overrides were all lost. React keeps a
  // subtree's state iff the element at that position has the same type and key, so that is what is compared, across
  // the flip in both directions.
  it("the pad's root keeps its type and key when the console's onOpenLineup appears and disappears (no remount mid-match)", () => {
    const baseProps = {
      fixtureId: "fx-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "session" as const },
      identity: { recordedBy: "user-1", deviceLinkId: null },
      entitlements: {},
      stageKind: null,
      rulesVersion: 1,
      canOrganise: true,
    };
    const onOpenLineup = () => {};
    const island = renderIsland<Parameters<typeof ScorePad>[0]>(ScorePad, { ...baseProps, onOpenLineup });
    const seen: { type: unknown; key: unknown; hostType: unknown }[] = [];
    const snap = () => {
      const [root] = island.tree();
      const host = (root?.props as { children?: { type?: unknown } }).children;
      seen.push({ type: root?.type, key: root?.key, hostType: host?.type });
    };
    snap(); // link present
    island.rerender(baseProps); // the first scored event: the console stops offering it
    snap(); // link gone
    island.rerender({ ...baseProps, onOpenLineup }); // and back (a void can reopen the window)
    snap();

    expect(seen.length, "anti-vacuity: all three states were read").toBe(3);
    for (const s of seen) {
      expect(s.type, "root type is the provider in every state").toBe(PadLineupLinkContext.Provider);
      expect(s.hostType, "the pad host is the provider's child in every state").toBe(PadHostV3);
    }
    expect(new Set(seen.map((s) => s.type)).size, "one root type across the flip").toBe(1);
    expect(new Set(seen.map((s) => s.key)).size, "one root key across the flip").toBe(1);
  });

  it("which entries a player's report wrote reaches the host (W7b PR 2: the pad does not list those made up)", () => {
    const reportedSpan = { from: 1, to: 4, stands: true };
    const island = renderIsland<Parameters<typeof ScorePad>[0]>(ScorePad, {
      fixtureId: "fx-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "session" },
      identity: { recordedBy: "user-1", deviceLinkId: null },
      entitlements: {},
      stageKind: null,
      rulesVersion: 1,
      canOrganise: true,
      reportedSpan,
    });
    const output = hostOf(island.tree()[0]);
    expect((output?.props as { reportedSpan?: unknown }).reportedSpan).toBe(reportedSpan);
  });

  it("a court screen's scan reaches the host verbatim (hall TV task 10 re-review: the pad then offers no ending)", () => {
    const marked = new Set(["ev-screen"]);
    const island = renderIsland(ScorePad, {
      fixtureId: "fx-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "device_link" as const, token: "dl_scan" },
      identity: { recordedBy: null, deviceLinkId: "dl-1" },
      entitlements: {},
      stageKind: "league",
      rulesVersion: 4,
      onRulesChanged: () => {},
      canOrganise: false,
      quickMatch: true,
      screenScan: true,
      // Task 10b: the rows the ledger read marked for this link, by identity.
      screenEntryIds: marked,
    });
    const output = hostOf(island.tree()[0]);
    expect(output?.type).toBe(PadHostV3);
    expect((output?.props as { screenEntryIds?: unknown }).screenEntryIds).toBe(marked);
    expect((output?.props as { screenScan?: unknown }).screenScan).toBe(true);
    expect((output?.props as { quickMatch?: unknown }).quickMatch, "the scan is not mistaken for the quick match flag").toBe(true);
  });

  it("the page's full-screen settings for a phone reach the host by identity; a page that gives none gives the host none", () => {
    const phone = { open: true, onBack: () => {} };
    const baseProps = {
      fixtureId: "fx-1",
      sportKey: "generic",
      moduleVersion: "1.0.0",
      resolvedConfig: genericConfig,
      home,
      away,
      initialEvents: [],
      auth: { kind: "session" as const },
      identity: { recordedBy: "user-1", deviceLinkId: null },
      entitlements: {},
      stageKind: "league",
      rulesVersion: 4,
      canOrganise: true,
    };
    const phoneOf = (props: Parameters<typeof ScorePad>[0]) => {
      const output = hostOf(renderIsland(ScorePad, props).tree()[0]);
      expect(output?.type).toBe(PadHostV3);
      return (output?.props as { phone?: unknown }).phone;
    };
    expect(phoneOf({ ...baseProps, phone })).toBe(phone);
    expect(phoneOf(baseProps)).toBeUndefined();
  });
});
