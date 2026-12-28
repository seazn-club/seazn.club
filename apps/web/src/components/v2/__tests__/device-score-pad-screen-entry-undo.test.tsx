// Task 10b (owner 2026-12-07: "apply rec, best for customer"): the person who set a quick match up undoes what a court screen's scan
// recorded, from their own pad, the deciding point included. The pad offers exactly what the ledger read says it may void: its own
// entries (`device_link_id`) and those the read marks `screen_entry_voidable` (server link-void.ts; tv-scan-authority.test.ts proves
// the mark is what the gate admits). This chrome derives nothing about screens itself.
// Sport: badminton (the rule reads no sport; the pad below the chrome is swept in screen-entry-activity.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import type { SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const api = vi.hoisted(() => ({
  posts: [] as { type: string; payload: unknown }[],
  events: [] as PadEventIn[],
  state: { status: "decided", outcome: { winner: "h" } as unknown },
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn((url: string, options?: { method?: string; json?: { type: string; payload: unknown } }) => {
      if (options?.method === "POST") {
        api.posts.push({ type: options.json!.type, payload: options.json!.payload });
        // What the server does with a void of the deciding point: the ledger grows, the match is open again.
        const target = (options.json!.payload as { event_id?: string }).event_id!;
        api.events = [...api.events, row("ev-void", api.events.length + 1, "core.void", ME, { voids_event_id: target })];
        api.state = { status: "in_play", outcome: null };
        return Promise.resolve({});
      }
      if (url.includes("/events")) return Promise.resolve(api.events);
      return Promise.resolve({ status: api.state.status, last_seq: api.events.length, summary: null, state: {}, outcome: api.state.outcome });
    }),
  };
});

const ME = "link-guest";
const SCREEN = "link-screen";

function row(id: string, seq: number, type: string, link: string, more: Partial<PadEventIn> = {}): PadEventIn {
  return { id, seq, type, payload: {}, recorded_at: "2026-12-07T10:00:00.000Z", voids_event_id: null, device_link_id: link, ...more };
}
/** What the ledger read answers a quick match's guest for an entry the screen's scan recorded. */
const marked = { screen_entry_voidable: true } as const;
/** The TV started it and played it out; the guest recorded nothing. */
const TV_PLAYED = [row("tv-1", 1, "core.start", SCREEN, marked), row("tv-2", 2, "badminton.rally", SCREEN, marked), row("tv-3", 3, "badminton.rally", SCREEN, marked)];

const sport: SportInfo = { key: "badminton", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 2, benchMax: 1 };
const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });

function props(events: PadEventIn[], over: { quickMatch?: boolean; tvScan?: boolean; decided?: boolean; link?: string } = {}) {
  const decided = over.decided ?? true;
  api.events = events;
  api.state = decided ? { status: "decided", outcome: { winner: "h" } } : { status: "in_play", outcome: null };
  const link = over.link ?? ME;
  return {
    token: "dl_test",
    deviceLinkId: link,
    fixture: { id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Tonight", division_name: "Pairs" },
    sport,
    home: side("h", "Ravi & Sam"),
    away: side("a", "Priya & Tom"),
    initialState: { status: api.state.status, last_seq: events.length, summary: null, state: {}, outcome: api.state.outcome },
    initialEvents: events,
    scorePadV2: {
      moduleVersion: "1.0.0",
      resolvedConfig: {},
      initialEvents: events.map((e) => ({ id: e.id, fixtureId: "f1", seq: e.seq, type: e.type, payload: e.payload, recordedAt: e.recorded_at, recordedBy: "u" })),
      entitlements: {},
      stageKind: "league",
      identity: { recordedBy: null, deviceLinkId: link },
    },
    quickMatch: over.quickMatch ?? true,
    tvScan: over.tvScan ?? false,
  };
}

const voidButtons = (tree: ReactElement[]) => tree.filter((e) => e.type === "button" && propsOf(e)["data-testid"] === "device-void-mine");
const words = (tree: ReactElement[]) => tree.map((e) => textOf(e)).join("\n");
const scorePad = (tree: ReactElement[]) => tree.find((e) => e.type === ScorePad);
const screenIdsOf = (tree: ReactElement[]) => [...((propsOf(scorePad(tree)!).screenEntryIds as ReadonlySet<string> | undefined) ?? [])];
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  api.posts.length = 0;
});

describe("a quick match's guest undoes the screen's entries from their own pad (task 10b)", () => {
  it("a match the TV decided: one button, worded as the screen's entry, voids the deciding point; the match reopens and the pad mounts on a ledger that has the void", async () => {
    const island = renderIsland(DeviceScorePad, props(TV_PLAYED));
    expect(scorePad(island.tree()), "premise: a decided badminton match mounts no inner pad").toBeUndefined();
    const [button, ...more] = voidButtons(island.tree());
    expect(more).toHaveLength(0);
    expect(button, "the setter is offered the undo").toBeDefined();
    expect(textOf(button!)).toContain("Void the last entry from the screen");
    expect(words(island.tree())).toContain("Result saved. To correct it, void the last entry from the screen and record it again.");

    (propsOf(button!).onClick as () => void)();
    await settle();
    await settle();
    expect(api.posts).toEqual([{ type: "core.void", payload: { event_id: "tv-3" } }]);

    const reopened = island.tree();
    const pad = scorePad(reopened);
    expect(pad, "open again: the pad is back").toBeDefined();
    expect((propsOf(pad!).initialEvents as { id: string }[]).map((e) => e.id), "mounted on the ledger as it is now, never the decided seed").toEqual([
      "tv-1",
      "tv-2",
      "tv-3",
      "ev-void",
    ]);
    // The second undo reaches the entry before: the voided one is skipped.
    (propsOf(voidButtons(reopened)[0]!).onClick as () => void)();
    await settle();
    expect(api.posts[1]).toEqual({ type: "core.void", payload: { event_id: "tv-2" } });
  });

  it("the label follows whose entry it would void: the guest's own later entry is 'my last entry', with the ordinary quick match line", () => {
    const island = renderIsland(DeviceScorePad, props([...TV_PLAYED, row("me-1", 4, "badminton.rally", ME)]));
    const [button] = voidButtons(island.tree());
    expect(textOf(button!)).toContain(en["device.undoMine"]);
    expect(textOf(button!)).not.toContain("screen");
    expect(words(island.tree())).toContain(en["device.quickMatch.resultSaved"]);
  });

  it("in play: the inner pad is handed the marked ids, and only them", () => {
    const events = [...TV_PLAYED, row("me-1", 4, "badminton.rally", ME), row("sys", 5, "core.note", "link-other")];
    const island = renderIsland(DeviceScorePad, props(events, { decided: false }));
    expect(screenIdsOf(island.tree())).toEqual(["tv-1", "tv-2", "tv-3"]);
  });

  it("a match a player reported: the inner pad is told which entries the report wrote, from the match's state", () => {
    const base = props(TV_PLAYED, { decided: false });
    const reported_span = { from: 1, to: 3, stands: true };
    const island = renderIsland(DeviceScorePad, { ...base, initialState: { ...base.initialState, reported_span } });
    expect(propsOf(scorePad(island.tree())!).reportedSpan).toEqual(reported_span);
  });

  it("nothing recorded yet: no button and no ids (the empty case)", () => {
    const island = renderIsland(DeviceScorePad, props([], { decided: false }));
    expect(voidButtons(island.tree())).toHaveLength(0);
    expect(screenIdsOf(island.tree())).toEqual([]);
  });

  it.each([
    { who: "an organiser's device link", quickMatch: false, tvScan: false },
    { who: "a screen's scan", quickMatch: true, tvScan: true },
    { who: "an organiser court's screen scan", quickMatch: false, tvScan: true },
  ])("$who gains nothing: the read marks nothing for it, so it is offered no one else's entry", ({ quickMatch, tvScan }) => {
    // What the read answers these links: the same rows, unmarked (tv-scan-authority.test.ts).
    const unmarked = TV_PLAYED.map((e) => ({ ...e, screen_entry_voidable: undefined }));
    for (const decided of [true, false]) {
      const island = renderIsland(DeviceScorePad, props(unmarked, { quickMatch, tvScan, decided, link: "link-mine" }));
      expect(voidButtons(island.tree()), `decided=${decided}`).toHaveLength(0);
      if (!decided) expect(screenIdsOf(island.tree())).toEqual([]);
      expect(words(island.tree())).not.toContain("from the screen");
    }
    // The pair: its own entry is still offered while the match is in play.
    const own = renderIsland(DeviceScorePad, props([...unmarked, row("mine", 4, "badminton.rally", "link-mine")], { quickMatch, tvScan, decided: false, link: "link-mine" }));
    expect(textOf(voidButtons(own.tree())[0]!)).toContain(en["device.undoMine"]);
  });

  // Review of task 10b: on a finished match there is no activity list under the pad, and "which entry" was only in `title=`,
  // which a phone cannot hover. The expected words are the ledger's own, built from the dictionary.
  const which = (tree: ReactElement[]) => tree.filter((e) => propsOf(e)["data-testid"] === "device-void-which").map((e) => textOf(e));
  const line = (seq: number, entry: string) => en["device.undoWhich"].replace("{seq}", String(seq)).replace("{entry}", entry);

  it("on a finished match a visible line says which entry the undo voids, and follows the button down the ledger", async () => {
    const played = TV_PLAYED.map((e) => (e.type === "badminton.rally" ? { ...e, payload: { wonBy: e.id === "tv-3" ? "a" : "h" } } : e));
    const island = renderIsland(DeviceScorePad, props(played));
    const point = (name: string) => `${en["event.badminton.rally"]} · ${en["eventCopy.pointTo"].replace("{name}", name)}`;
    expect(which(island.tree())).toEqual([line(3, point("Priya & Tom"))]);
    // After the undo the match is open: the activity list names the entries, and the line is gone.
    (propsOf(voidButtons(island.tree())[0]!).onClick as () => void)();
    await settle();
    await settle();
    expect(voidButtons(island.tree()), "premise: there is still an undo in play").toHaveLength(1);
    expect(which(island.tree())).toEqual([]);
  });

  it("an entry with no short sentence is named by its kind alone, never by its raw fields", () => {
    let checked = 0;
    for (const [type, payload, key] of [
      ["core.start", {}, "event.core.start"],
      ["cricket.ball", { runs: 4, extras: 0 }, "event.cricket.ball"],
      ["cricket.innings.summary", { runs: 120, wickets: 3 }, "event.cricket.innings.summary"],
      ["cricket.interruption", { kind: "rain" }, "event.cricket.interruption"],
    ] as const) {
      const island = renderIsland(DeviceScorePad, props([row("me-1", 7, type, ME, { payload })]));
      expect(which(island.tree()), type).toEqual([line(7, en[key])]);
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("no line where there is no undo: nothing recorded, and a screen's own scan of a finished match", () => {
    expect(which(renderIsland(DeviceScorePad, props([])).tree())).toEqual([]);
    expect(which(renderIsland(DeviceScorePad, props([row("mine", 1, "core.start", ME)], { tvScan: true })).tree())).toEqual([]);
  });

  it("the new words are in every language, and name the screen", () => {
    const SCREEN_WORD = { en: "screen", es: "pantalla", fr: "écran", nl: "scherm" } as const;
    let checked = 0;
    for (const [locale, dict] of Object.entries({ en, es, fr, nl })) {
      for (const key of ["device.undoScreen", "device.quickMatch.resultSavedScreen", "pad.activity.fromScreen"]) {
        expect((dict as Record<string, string>)[key]?.toLowerCase(), `${locale} ${key}`).toContain(SCREEN_WORD[locale as keyof typeof SCREEN_WORD]);
        checked += 1;
      }
    }
    expect(checked).toBe(12);
  });
});
