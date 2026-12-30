// "Void my last entry" on a device link and "Void last entry" on the console: the page around the pad writes them, and the pad is not the page. So the
// pad has to be told at once (it kept the old score for up to 12 s, and a second press took back one entry more), and what the pad still holds is newer
// than anything the page knows (the press took back an older rally). The server here answers as the real one does: by the seq a write names. One sport:
// both pages do this before any sport is asked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DeviceScorePad, type PadEventIn } from "../device-score-pad";
import { FixtureConsole, type SportInfo } from "../fixture-console";
import { registerPadFlush } from "../scorepad/pad-flush";
import type { PendingEvent } from "../scorepad/types";
import { memoryQueueStore } from "../scorepad/queue-store";
import { ScorePad } from "../scorepad/registry";
import { ActivityPanel } from "../scorepad/v3/activity";

const screen = vi.hoisted(() => ({ mode: "wide" as "wide" | "phone" }));
vi.mock("../scorepad/v3/phone/use-phone-pad", () => ({ usePhonePad: () => screen.mode }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const LINK = "link-1";
type Write = { type: string; payload: { event_id?: string }; expected_seq: number };
const server = vi.hoisted(() => ({ rows: [] as PadEventIn[], writes: [] as Write[] }));
const row = (type: string, more: Partial<PadEventIn> = {}): PadEventIn => {
  const seq = server.rows.length + 1;
  const made = { id: `ev-${seq}`, seq, type, payload: {}, recorded_at: "2026-12-30T10:00:00.000Z", recorded_by: null, voids_event_id: null, device_link_id: LINK, ...more };
  server.rows.push(made);
  return made;
};
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      if (options?.method === "POST") {
        const write = options.json as Write;
        server.writes.push(write);
        if (write.expected_seq !== server.rows.length) throw new actual.ApiV1Error("raw", 409, "SEQ_CONFLICT");
        row(write.type, { payload: write.payload, voids_event_id: write.payload.event_id ?? null });
        return {};
      }
      if (url.includes("/events")) return server.rows.filter(({ seq }) => seq > Number(new URL(url, "http://pad.test").searchParams.get("since_seq") ?? 0));
      return { status: "in_play", last_seq: server.rows.length, summary: null, state: {}, outcome: null };
    }),
  };
});

const sport: SportInfo = { key: "badminton", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 1, benchMax: 0 };
const side = (id: string, name: string) => ({ id, name, members: [], lineup: [] });
const common = () => ({
  sport, home: side("h", "Nia"), away: side("a", "Mira"),
  initialState: { status: "in_play", last_seq: server.rows.length, summary: null, state: {}, outcome: null },
  initialEvents: [...server.rows],
});
const bootstrap = (deviceLinkId: string | null) => ({ moduleVersion: "1.0.0", resolvedConfig: {}, initialEvents: [], entitlements: {}, stageKind: null, identity: { recordedBy: null, deviceLinkId } });
const PAGES = {
  "the device link's page": () =>
    renderIsland(DeviceScorePad, {
      ...common(), token: "dl_test", deviceLinkId: LINK, scorePadV2: bootstrap(LINK),
      fixture: { id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Cup", division_name: "Open" },
    }),
  "the console": () =>
    renderIsland(FixtureConsole, {
      ...common(), canEdit: true, canOrganise: true, stageKind: null, scorePadV2: bootstrap(null), viewerPlan: "community" as const,
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
    }),
};

const within = (node: ReactNode): ReactElement[] =>
  Array.isArray(node) ? node.flatMap(within) : isValidElement(node) ? [node, ...within(propsOf(node).children as ReactNode)] : [];
/** The one button with a `title`; the console's is in the footer of its list. */
const button = (tree: ReactElement[]) => {
  const list = tree.find((e) => e.type === ActivityPanel);
  return [...tree, ...(list === undefined ? [] : within(propsOf(list).footer as ReactNode))].find((e) => e.type === "button" && propsOf(e).title !== undefined)!;
};
const wait = () => vi.advanceTimersByTimeAsync(1_000);

const undo: (() => void)[] = [];
/** A pad that holds this many entries. `send`: what becomes of them when it is asked for them. */
const padHolds = async (many: number, send: "sends" | "cannot send") => {
  const store = memoryQueueStore();
  for (let i = 0; i < many; i++) await store.put({ idempotencyKey: `held-${i}` } as PendingEvent);
  undo.push(registerPadFlush(async () => {
    if (send === "cannot send") return;
    for (let i = 0; i < many; i++) row("badminton.rally");
    await store.clear();
  }, store));
};

beforeEach(() => {
  vi.useFakeTimers();
  screen.mode = "wide";
  server.rows = [];
  server.writes = [];
  for (const type of ["core.start", "badminton.rally", "badminton.rally"]) row(type);
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  vi.useRealTimers();
});

describe.each(Object.entries(PAGES))("%s", (name, open) => {
  const press = async (page: ReturnType<typeof open>) => {
    (propsOf(button(page.tree())).onClick as () => void)();
    await wait();
  };
  const voided = () => server.writes.map(({ type, payload }) => [type, payload.event_id]);
  /** The page's line about a write that was not made. */
  const said = (page: ReturnType<typeof open>) => page.tree().map((e) => propsOf(e).children).filter((words) => typeof words === "string" && /^(Failed|Score moved on)/.test(words));

  it("two presses take back the last two entries, one each", async () => {
    const page = open();
    await press(page);
    await press(page);
    expect(voided()).toEqual([["core.void", "ev-3"], ["core.void", "ev-2"]]);
  });

  it("an entry the pad still holds is sent first, and is the one that is taken back", async () => {
    await padHolds(2, "sends");
    const page = open();
    await press(page);
    expect(server.writes).toEqual([expect.objectContaining({ type: "core.void", payload: { event_id: "ev-5" }, expected_seq: 5 })]);
    expect(said(page)).toEqual([]);
  });

  it("what the pad holds cannot be sent: no older entry is taken back, and it says so", async () => {
    await padHolds(1, "cannot send");
    const page = open();
    await press(page);
    expect(voided()).toEqual([]);
    expect(said(page)).toEqual([expect.stringMatching(/^Failed/)]);
    expect(propsOf(button(page.tree())).disabled, "and it can be pressed again").toBe(false);
  });

  it("another scorer's entry came between: nothing is taken back before the scorer has seen it", async () => {
    await padHolds(1, "sends");
    const page = open();
    row("badminton.rally", { device_link_id: name === "the console" ? "link-2" : LINK }); // the same link on another phone looks no different
    await press(page);
    expect(voided()).toEqual([]);
    expect(said(page)).toEqual([expect.stringMatching(/^Score moved on another device/)]);
  });
});

it("the device link's pad gets the page's own ledger with the void in it, and does not wait for its next look at the server", async () => {
  const page = PAGES["the device link's page"]();
  const known = () => (propsOf(page.tree().find((e) => e.type === ScorePad)!).initialEvents as EventEnvelope[]).map(({ seq, type, voids }) => [seq, type, voids]);
  expect(known()).toEqual([]);
  (propsOf(button(page.tree())).onClick as () => void)();
  await wait();
  expect(known()).toEqual([[1, "core.start", undefined], [2, "badminton.rally", undefined], [3, "badminton.rally", undefined], [4, "core.void", "ev-3"]]);
});

it("on a phone the line under the button says which entry goes: after the pad sent a newer one, neither goes before that line is right", async () => {
  screen.mode = "phone";
  await padHolds(1, "sends");
  const page = PAGES["the device link's page"]();
  const top = () => within((propsOf(page.tree().find((e) => e.type === ScorePad)!).phone as { activityTop: ReactNode }).activityTop);
  const named = () => String(propsOf(top().find((e) => propsOf(e)["data-testid"] === "device-void-which")!).children);
  const press = async () => {
    (propsOf(top().find((e) => propsOf(e)["data-testid"] === "device-void-mine")!).onClick as () => void)();
    await wait();
  };
  expect(named()).toMatch(/entry 3:/);
  await press();
  expect([server.writes, named()]).toEqual([[], expect.stringMatching(/entry 4:/)]);
  await press();
  expect(server.writes.map(({ payload }) => payload.event_id)).toEqual(["ev-4"]);
});
