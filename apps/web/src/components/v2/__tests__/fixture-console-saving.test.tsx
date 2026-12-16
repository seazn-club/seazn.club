// G4 T1 (#267, #273, #271) — the console's write path, driven through its REAL `post()` (the harness renders the console
// and the test calls the `forfeit` / `send` it hands the dialog and the Start button; only the wire, `apiV1`, is doubled).
//
//  #267 a write that LANDED is never reported as refused because the page read-back after it failed — it retries the read
//       once, and when that fails too the ack's own answer moves the status chip and a quiet line says why.
//  #273 a refused write puts its reason at the TOP of the console (not below the ledger) and re-reads the match, so the
//       console stops offering what the server just refused.
//  #271 Start hands the pad the console's own fresh ledger, so the winner buttons need no page refresh to appear.
//
// Expected values are the product's: the chip words are the status dictionary's, the wire shapes are `ScoreOutcome`'s
// (server/usecases/scoring.ts) and the ledger the pad is seeded with is the one the server's `/events` returned.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { foldMatch } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import type { EventEnvelope } from "@seazn/engine/core";
import { FixtureConsole } from "@/components/v2/fixture-console";
import type { EventIn, SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: vi.fn() };
});

const en = (key: MessageKey) => tRuntime(messages, key);

const generic = builtinModules.find((m) => m.key === "generic")!;
const CFG = generic.configSchema.parse(Object.values(generic.variants)[0] ?? {});
const sport: SportInfo = { key: "generic", config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const HOME: SideInfo = { id: "home-1", name: "Riverside FC", members: [], lineup: [] };
const AWAY: SideInfo = { id: "away-1", name: "Summit Athletic", members: [], lineup: [] };
const LINEUPS = defaultLineupPair(generic.positions);
const START = makeEnvelope(1, { type: "core.start", payload: {} });

const rowsOf = (ledger: readonly EventEnvelope[]): EventIn[] =>
  ledger.map((e) => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, recorded_at: "2026-10-09T10:00:00Z", voids_event_id: e.voids ?? null }));

/** What a walkover for HOME leaves behind: the match is decided, one event on the ledger. */
const WALKOVER_OUTCOME = { kind: "award", winner: HOME.id, loser: AWAY.id, reason: "walkover" };
/** `ScoreOutcome` (server/usecases/scoring.ts): the answer to the write. */
const walkoverAck = { seq: 1, state_summary: null, outcome: WALKOVER_OUTCOME, status: "forfeited", event_id: "e-1", rules_version: 1 };
const FORFEIT = { by: AWAY.id, reason: "walkover" as const };

function baseProps(status: "scheduled" | "forfeited" = "scheduled") {
  return {
    fixture: { id: "f1", status, scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
    sport,
    home: HOME,
    away: AWAY,
    initialState: { status, last_seq: 0, summary: null, state: null, outcome: null },
    initialEvents: [] as EventIn[],
    canEdit: true,
    canOrganise: true,
    stageKind: null,
    viewerPlan: "community" as const,
    initialPanel: "actions" as const,
    scorePadV2: {
      moduleVersion: generic.version,
      resolvedConfig: CFG,
      initialEvents: [] as EventEnvelope[],
      entitlements: {},
      stageKind: null,
      identity: { recordedBy: "user-1", deviceLinkId: null },
    },
  };
}

const isPost = (url: string, init: unknown) => url.endsWith("/events") && (init as { method?: string } | undefined)?.method === "POST";
const posts = () => vi.mocked(apiV1).mock.calls.filter(([url, init]) => isPost(url, init));
const stateReads = () => vi.mocked(apiV1).mock.calls.filter(([url]) => url.endsWith("/state")).length;
const byTestid = (tree: ReactElement[], testid: string) => tree.filter((e) => propsOf(e)["data-testid"] === testid);
const click = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();
const chipWord = (tree: ReactElement[]) =>
  textOf(tree.find((e) => e.type === "span" && String(propsOf(e).className ?? "").split(/\s+/u).includes("badge"))!);

/** The Forfeit dialog's own `forfeit` send, the way the console hands it over once `score-forfeit` is clicked. */
function openForfeit() {
  const island = renderIsland(FixtureConsole, baseProps());
  click(byTestid(island.tree(), "score-forfeit")[0]);
  const dialog = island.tree().find((e) => typeof e.type === "function" && propsOf(e).model !== undefined && propsOf(e).forfeit !== undefined);
  if (dialog === undefined) throw new Error("score-forfeit did not open the forfeit dialog");
  return { island, forfeit: propsOf(dialog).forfeit as (p: unknown) => Promise<{ ok: boolean; message?: string }>, dialog: () => island.tree().find((e) => typeof e.type === "function" && propsOf(e).forfeit !== undefined) };
}

beforeEach(() => {
  vi.useFakeTimers();
  // The dialog registers its keydown trap on `document` in an effect.
  vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {}, activeElement: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(apiV1).mockReset();
});

describe("#267: a write that landed is never reported as refused because the read-back after it failed", () => {
  it("the first read-back fails, the second lands: the walkover is saved, the chip reads forfeited, no refusal", async () => {
    let stateCalls = 0;
    vi.mocked(apiV1).mockImplementation(((url: string, init?: unknown) => {
      if (isPost(url, init)) return Promise.resolve(walkoverAck);
      if (url.includes("/events")) return Promise.resolve(rowsOf([START]));
      stateCalls++;
      if (stateCalls === 1) return Promise.reject(new ApiV1Error("Server error", 500, "INTERNAL"));
      return Promise.resolve({ status: "forfeited", last_seq: 1, summary: null, state: foldMatch(generic, CFG, LINEUPS, [START]), outcome: WALKOVER_OUTCOME });
    }) as typeof apiV1);
    const { island, forfeit } = openForfeit();
    expect(chipWord(island.tree()), "premise: the page opened on a scheduled match").toBe(en("score.status.scheduled"));

    const sent = forfeit(FORFEIT);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await sent, "the write landed: ok, whatever the read-back did").toEqual({ ok: true });

    expect(posts(), "one write, never sent twice").toHaveLength(1);
    expect(stateReads(), "the read-back was tried again").toBe(2);
    expect(chipWord(island.tree()), "the chip follows the match").toBe(en("score.status.forfeited"));
    expect(byTestid(island.tree(), "forfeit-refusal")).toHaveLength(0);
    expect(byTestid(island.tree(), "score-saved-not-refreshed"), "the second read landed: nothing to apologise for").toHaveLength(0);
  });

  it("both read-backs fail: still ok — the ack moves the chip and a quiet line says the page could not refresh", async () => {
    vi.mocked(apiV1).mockImplementation(((url: string, init?: unknown) => {
      if (isPost(url, init)) return Promise.resolve(walkoverAck);
      return Promise.reject(new ApiV1Error("Server error", 500, "INTERNAL"));
    }) as typeof apiV1);
    const { island, forfeit } = openForfeit();

    const sent = forfeit(FORFEIT);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await sent, "a landed write is never 'failed'").toEqual({ ok: true });

    expect(chipWord(island.tree()), "the ack's own status, not the stale 'scheduled'").toBe(en("score.status.forfeited"));
    const note = byTestid(island.tree(), "score-saved-not-refreshed");
    expect(note, "one quiet line").toHaveLength(1);
    expect(textOf(note[0]!)).toBe(en("score.savedNotRefreshed"));
    expect(propsOf(note[0]!).role, "a status, not an alert: nothing failed").toBe("status");
    expect(byTestid(island.tree(), "forfeit-refusal")).toHaveLength(0);
    expect(island.tree().some((e) => e.type === "p" && textOf(e) === en("score.failed")), "no 'Failed' error line").toBe(false);
  });
});

describe("#273: a refused write shows its reason at the top of the console and re-reads the match", () => {
  it("a walkover on a decided board is refused (422): the reason sits above the pad and the ledger, and the chip catches up", async () => {
    const decided = foldMatch(generic, CFG, LINEUPS, [START]);
    vi.mocked(apiV1).mockImplementation(((url: string, init?: unknown) => {
      if (isPost(url, init)) return Promise.reject(new ApiV1Error("Match already decided", 422, "ALREADY_DECIDED"));
      if (url.includes("/events")) return Promise.resolve(rowsOf([START]));
      return Promise.resolve({ status: "forfeited", last_seq: 1, summary: null, state: decided, outcome: WALKOVER_OUTCOME });
    }) as typeof apiV1);
    const { island, forfeit, dialog } = openForfeit();
    expect(chipWord(island.tree()), "premise: the console still believes the match is scheduled").toBe(en("score.status.scheduled"));

    const r = await forfeit(FORFEIT);
    expect(r.ok, "the server refused it").toBe(false);
    (propsOf(dialog()!).onRefused as (m: string) => void)(r.message!);
    expect(dialog(), "the refusal closed the dialog").toBeUndefined();

    const banner = byTestid(island.tree(), "forfeit-refusal");
    expect(banner, "the reason is on the console").toHaveLength(1);
    expect(textOf(banner[0]!)).toBe(r.message);
    // Top of the console: before the panel bar, the pad's section and the ledger — in source order, which is display order.
    const order = island.tree();
    const at = (pick: (e: ReactElement) => boolean) => order.findIndex(pick);
    const bannerAt = at((e) => propsOf(e)["data-testid"] === "forfeit-refusal");
    for (const role of ["console-panels", "console-scoring", "console-after-pad"]) {
      const roleAt = at((e) => propsOf(e)["data-role"] === role);
      expect(roleAt, `${role} is on the page`).toBeGreaterThan(-1);
      expect(bannerAt, `the reason comes before ${role}`).toBeLessThan(roleAt);
    }
    // The console re-read the match after the refusal: it no longer offers the walkover on a stale 'scheduled'.
    expect(stateReads(), "the refusal re-read /state").toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(chipWord(island.tree()), "the chip shows the decided match").toBe(en("score.status.forfeited"));
  });
});

// G4 final review (headless check at 320): the banner is scrolled into view (`block: "nearest"`), which parks its top edge at the
// viewport's top - UNDER the sticky site header, so its first line was hidden. A scroll margin the size of the header clears it.
// The header's height is the app's own token (`--app-header-h`, globals.css), never a number typed here.
describe("#273: the refusal banner, scrolled into view, lands below the sticky site header", () => {
  it("carries a scroll margin of the header's height token plus clearance, and that token and sticky header exist", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = (rel: string) => readFileSync(join(process.cwd(), "src", rel), "utf8");
    // The premise: a sticky header that the scrolled element can slide under, and the token that sizes it.
    expect(src("components/nav.tsx"), "the site header is sticky at the top").toMatch(/<header className="[^"]*\bsticky top-0\b/);
    const token = /--app-header-h:\s*(\d+)px/.exec(src("app/globals.css"));
    expect(token, "globals.css defines --app-header-h in px").not.toBeNull();
    const headerPx = Number(token![1]);
    expect(headerPx, "the token is a real height").toBeGreaterThan(0);

    const decided = foldMatch(generic, CFG, LINEUPS, [START]);
    vi.mocked(apiV1).mockImplementation(((url: string, init?: unknown) => {
      if (isPost(url, init)) return Promise.reject(new ApiV1Error("Match already decided", 422, "ALREADY_DECIDED"));
      if (url.includes("/events")) return Promise.resolve(rowsOf([START]));
      return Promise.resolve({ status: "forfeited", last_seq: 1, summary: null, state: decided, outcome: WALKOVER_OUTCOME });
    }) as typeof apiV1);
    const { island, forfeit, dialog } = openForfeit();
    const r = await forfeit(FORFEIT);
    (propsOf(dialog()!).onRefused as (m: string) => void)(r.message!);
    const [banner] = byTestid(island.tree(), "forfeit-refusal");
    expect(banner, "the banner is up").toBeDefined();

    const margin = String(propsOf(banner!).className ?? "")
      .split(/\s+/u)
      .map((c) => /^scroll-mt-\[calc\(var\(--app-header-h\)\+([\d.]+)rem\)\]$/u.exec(c))
      .find((m) => m !== null);
    expect(margin, "a scroll margin of the header token plus clearance").toBeTruthy();
    const clearanceRem = Number(margin![1]);
    expect(clearanceRem, "clearance beyond the header itself").toBeGreaterThan(0);
    // The banner's top edge lands at header + clearance, so it is below the header's bottom (the token) at any root font size.
    expect(headerPx + clearanceRem * 16, "below the header").toBeGreaterThan(headerPx);
  });
});

describe("#271: Start seeds the pad with the console's own fresh ledger", () => {
  it("before Start the pad holds the page's bootstrap; once Start lands it holds the ledger the console just read", async () => {
    vi.mocked(apiV1).mockImplementation(((url: string, init?: unknown) => {
      if (isPost(url, init)) return Promise.resolve({ seq: 1, state_summary: null, outcome: null, status: "in_play", event_id: START.id, rules_version: 1 });
      if (url.includes("/events")) return Promise.resolve(rowsOf([START]));
      return Promise.resolve({ status: "in_play", last_seq: 1, summary: null, state: foldMatch(generic, CFG, LINEUPS, [START]), outcome: null });
    }) as typeof apiV1);
    const island = renderIsland(FixtureConsole, baseProps());
    const pad = () => island.tree().find((e) => typeof e.type === "function" && propsOf(e).fixtureId === "f1" && propsOf(e).onPartialResolver !== undefined);
    expect(pad(), "the pad is mounted before Start").toBeDefined();
    expect(propsOf(pad()!).initialEvents, "premise: the page's bootstrap had no ledger").toEqual([]);

    const start = byTestid(island.tree(), "score-start-match");
    expect(start, "exactly one Start match button").toHaveLength(1);
    expect(textOf(start[0]!)).toBe(en("score.startMatch"));
    click(start[0]);
    expect(textOf(byTestid(island.tree(), "score-start-match")[0]!), "while it runs, the button says so").toBe(en("score.starting"));
    await vi.advanceTimersByTimeAsync(0);

    expect(posts(), "Start was sent once, as core.start").toHaveLength(1);
    expect((posts()[0]![1] as { json: { type: string } }).json.type).toBe("core.start");
    const seeded = propsOf(pad()!).initialEvents as EventEnvelope[];
    expect(seeded.map((e) => [e.seq, e.type]), "the pad was handed core.start without waiting for a page refresh").toEqual([[1, "core.start"]]);
    expect(seeded[0]!.fixtureId, "in the envelope shape the pad folds").toBe("f1");
  });
});
