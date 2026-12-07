// Task 10b: the pad below the chrome offers the SAME entries the chrome does. `screenEntryIds` is what the ledger read told this link it
// may void besides its own (a quick match's guest and a court screen's entries, server link-void.ts); the REAL `PadHostV3`, server
// rendered, must put Void and "recorded from the screen" on exactly those rows, offer the ribbon's Take back for the newest of them, and
// let the ending prompt void a marked sanction. Without the ids (every other link) nothing is added. Swept over every engine sport.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule, ModuleEvent } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import type { PadTransport } from "../../transport";
import { PadHostV3 } from "../pad-host";
import { resolvePad } from "../registry";

const modules = builtinModules as readonly AnySportModule[];
const FROM_SCREEN = "recorded from the screen";

const noTransport: PadTransport = {
  async appendEvent() {
    throw new Error("screen-entry-activity.test: a server render sends nothing");
  },
  async listEventsSince() {
    return [];
  },
  async getLastSeq() {
    return 0;
  },
  async fetchState() {
    return { status: "in_play", last_seq: 0, state: null, summary: null, outcome: null };
  },
};
function enT(key: string, vars?: Record<string, string | number>): string {
  const raw = (en as Record<string, string>)[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : raw;
}
function renderHost(m: AnySportModule, events: readonly EventEnvelope[], screenEntryIds: ReadonlySet<string> | undefined): string {
  return renderToStaticMarkup(
    createElement(
      DictProvider,
      { dict: en as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>,
      createElement(PadHostV3, {
        module: m,
        // The sport's first system variant, from the engine's own list.
        cfg: m.configSchema.parse(Object.values(m.variants)[0]),
        stageKind: "league",
        canOrganise: false,
        ...(screenEntryIds === undefined ? {} : { screenEntryIds }),
        entrantNames: { home: "Asha Rao", away: "Bo Lindqvist" },
        sideWords: {},
        fixtureId: "fx-screen-entry",
        lineups: defaultLineupPair(m.positions),
        identity: { recordedBy: null, deviceLinkId: "dl-guest" },
        transport: noTransport,
        entitlements: {},
        initialEvents: events,
        queueDbName: "screen-entry-ssr",
        skin: resolvePad(m.key, enT),
        auth: { kind: "device_link", token: "dl_test" },
      }),
    ),
  );
}

const ledger = (rows: readonly { type: string; payload: unknown }[]): EventEnvelope[] =>
  rows.map((r, i) => makeEnvelope(i + 1, { type: r.type, payload: r.payload } as ModuleEvent));
const rowsOf = (html: string) => html.split("<li ").slice(1).map((chunk) => chunk.slice(0, chunk.indexOf("</li>")));
const idsWhere = (html: string, needle: string) =>
  rowsOf(html)
    .filter((row) => row.includes(needle))
    .map((row) => /data-event-id="([^"]+)"/.exec(row)![1]!)
    .sort();

describe("the pad offers a marked screen entry like one of its own (task 10b)", () => {
  it("every engine sport: Void, the 'from the screen' words and the ribbon's Take back sit on the marked rows and nowhere else", () => {
    let checked = 0;
    for (const m of modules) {
      const events = ledger([
        { type: "core.start", payload: {} },
        { type: "core.note", payload: { text: "the screen's" } },
        { type: "core.note", payload: { text: "someone else's" } },
        { type: "core.note", payload: { text: "the screen's, newest" } },
      ]);
      expect(new Set(events.map((e) => e.id)).size, `${m.key}: premise, four ids`).toBe(4);
      const mine = [events[1]!.id, events[3]!.id].sort();

      const plain = renderHost(m, events, undefined);
      expect(rowsOf(plain), `${m.key}: the ledger lists every row`).toHaveLength(4);
      expect(idsWhere(plain, 'data-role="v3-activity-void"'), `${m.key}: without marks, nothing to void`).toEqual([]);
      expect(plain, `${m.key}`).not.toContain(FROM_SCREEN);
      expect(plain, `${m.key}: no Take back of someone else's entry`).not.toContain('data-role="v3-ribbon-undo"');

      const marked = renderHost(m, events, new Set(mine));
      expect(idsWhere(marked, 'data-role="v3-activity-void"'), `${m.key}: Void on the marked rows`).toEqual(mine);
      expect(idsWhere(marked, FROM_SCREEN), `${m.key}: and they say whose they are`).toEqual(mine);
      expect(marked, `${m.key}: the newest row is marked, so the ribbon takes it back`).toContain('data-role="v3-ribbon-undo"');
      checked += 1;
    }
    expect(checked).toBe(modules.length);
    expect(checked).toBeGreaterThan(5);
  });

  it("a pending ending whose sanction row is marked: the prompt lets this link void it, as the server would; unmarked, it does not", () => {
    const declaring = modules.filter((m) => (m.sanctionEnding?.endLevels.length ?? 0) > 0);
    let checked = 0;
    for (const m of declaring) {
      const events = ledger([
        { type: "core.start", payload: {} },
        { type: m.sanctionEnding!.eventType, payload: { by: "H", level: m.sanctionEnding!.endLevels[0]! } },
      ]);
      const plain = renderHost(m, events, undefined);
      expect(plain, `${m.key}: premise, the ending is pending`).toContain('data-testid="pad-ending-pending"');
      expect(plain, `${m.key}`).not.toContain('data-testid="pad-ending-void"');
      expect(renderHost(m, events, new Set([events[1]!.id])), `${m.key}`).toContain('data-testid="pad-ending-void"');
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  // The amend's re-check runs on a tap, which no server render reaches. The panel draws the badge from the same set the void uses,
  // so a re-check reading `ownEventIds` alone would make the badge on a marked row a dead tap.
  it("in the host's source every void reader takes the one set; only the shared clock reads the pad's own ids", () => {
    const src = readFileSync(resolve(import.meta.dirname, "../pad-host.tsx"), "utf8");
    const call = (opening: string) => {
      const at = src.indexOf(opening);
      expect(at, `${opening} is in the host`).toBeGreaterThan(-1);
      return src.slice(at, src.indexOf(");", at));
    };
    let checked = 0;
    for (const opening of ["const undoTarget = ribbonUndoTarget(", "const stillAmendable = canAmendRow("]) {
      expect(call(opening), opening).toContain("voidableIds,");
      expect(call(opening), opening).not.toContain("pipeline.ownEventIds");
      checked += 1;
    }
    expect(src).toContain("ownEventIds={voidableIds}");
    expect(src).toContain("ownEventIds: voidableIds,");
    expect(src).toContain("`${props.module.key}.clock`, pipeline.ownEventIds)");
    expect(checked).toBe(2);
  });
});
