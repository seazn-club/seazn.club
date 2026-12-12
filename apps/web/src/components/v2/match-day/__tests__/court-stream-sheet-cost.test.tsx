// PR 4 D3 (m9): the court switch's destination radios say what a stream to each costs. Court, auto and phone starts stream to the
// destination the court link names, so a credit can be spent with no pick made on the match page; the court sheet is where that cost
// shows. The cost is the SERVER's (`streamCostTable`, read by the match-day page); this file proves the sheet draws what it is handed
// and nothing it was not.
//
// `apps/web` vitest is `environment: "node"`: the radios are rendered to markup (as court-stream-ssr.test.tsx does), and the seam
// from the sheet to the picker is read off the sheet's own element tree. Expected words are the dictionaries' own, by key; the rule
// (Seazn is a credit on every plan; an own channel is free only with an Event Pass) is typed from the design, never read from the code.
//
// Sport: not applicable - a destination is sport-agnostic.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { courtTargets } from "@/lib/match-day/court-stream";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { CourtStreamSheet, TargetPicker } from "@/components/v2/match-day/court-stream-sheet";
import type { MatchDayCtx } from "@/components/v2/match-day/court-focus";
import type { StreamCostShown, StreamCostTable } from "@/server/relay/domain/stream-cost";
import { StreamTargetKind, type StreamTarget } from "@/server/api-v1/schemas";
import publicEn from "@/dictionaries/en/public.json";

const DICTS: Record<string, Dict> = { en, es, fr, nl } as Record<string, Dict>;
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;

const FREE: StreamCostShown = { credits: 0, reason: "event_pass" };
const PAID: StreamCostShown = { credits: 1, reason: "per_match" };
const KINDS = StreamTargetKind.options;
/** The design's table (spec section 6): an own channel is free only with a live Event Pass; Seazn and the composed mode are a credit always. */
const table = (pass: boolean): StreamCostTable => ({
  passthrough: Object.fromEntries(KINDS.map((k) => [k, pass && k !== "seazn" ? FREE : PAID])) as StreamCostTable["passthrough"],
  composed: Object.fromEntries(KINDS.map((k) => [k, PAID])) as StreamCostTable["composed"],
});

const target = (id: string, kind: StreamTarget["kind"], youtube: StreamTarget["youtube"] = null): StreamTarget =>
  ({ id, kind, label: `Dest ${id}`, watchUrl: null, createdAt: "2026-10-01T00:00:00.000Z", keyHint: null, inUse: null, youtube }) as StreamTarget;
const yt = { connectionId: "c1", channelId: "UC1", channelTitle: "Riverside Live", privacy: "public", madeForKids: false, status: "connected", liveState: "enabled", termsOutdated: false, openBroadcasts: 0 } as StreamTarget["youtube"];
const LIST = [target("a", "youtube", yt), target("s", "seazn")];

const pick = (costs: StreamCostTable | null | undefined, d: Dict = en as Dict) =>
  renderToStaticMarkup(<TargetPicker dict={d} state={{ status: "ok", list: LIST }} value={null} onChange={() => {}} costs={costs} />);
/** The cost line inside ONE radio (a `label`), by the destination's own label text. */
const rowOf = (html: string, label: string): string => {
  const rows = html.split("<label").slice(1).map((r) => r.split("</label>")[0]!);
  const row = rows.find((r) => r.includes(label));
  if (!row) throw new Error(`no radio for ${label}`);
  return row;
};
const COST = "md-cs-target-cost";

describe("PR 4 D3: the court sheet's radios carry the cost line", () => {
  it("on an Event Pass: Seazn carries 'Uses 1 Seazn credit per match.', the free own channel carries nothing (the plan's reading: a line when the default would spend a credit)", () => {
    const html = pick(table(true));
    expect(count(html, "md-cs-target"), "PREMISE: both destinations are listed").toBe(2);
    expect(count(html, COST), "exactly one line, on the costed row").toBe(1);
    expect(rowOf(html, "Dest s")).toContain(`data-testid="${COST}"`);
    expect(rowOf(html, "Dest s")).toContain("Uses 1 Seazn credit per match.");
    expect(rowOf(html, "Dest a"), "the free row says nothing").not.toContain(COST);
    expect(rowOf(html, "Dest a")).not.toContain("credit");
  });

  it("without a pass: BOTH rows cost a credit and say so (the empty-pass case, and the contrast that makes the pass test mean something)", () => {
    const html = pick(table(false));
    expect(count(html, COST)).toBe(2);
    for (const label of ["Dest s", "Dest a"]) expect(rowOf(html, label), label).toContain("Uses 1 Seazn credit per match.");
  });

  it("told nothing (no table, null, undefined): no line anywhere - unknown is never drawn as free or as a price", () => {
    let checked = 0;
    for (const costs of [undefined, null]) {
      const html = pick(costs);
      expect(count(html, "md-cs-target"), "PREMISE: the radios drew").toBe(2);
      expect(count(html, COST)).toBe(0);
      expect(html).not.toContain("Seazn credit per match");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the line is drawn per the TABLE, not per kind: a table that makes YouTube a credit and Seazn free flips the rows (checked=2 tables)", () => {
    const flipped: StreamCostTable = {
      passthrough: { ...table(true).passthrough, seazn: FREE, youtube: PAID },
      composed: table(true).composed,
    };
    const html = pick(flipped);
    expect(count(html, COST)).toBe(1);
    expect(rowOf(html, "Dest a")).toContain(COST);
    expect(rowOf(html, "Dest s")).not.toContain(COST);
  });

  it("swept over every destination kind the schema lists: only the court destinations draw radios, and a costed one always carries the line (checked = the court kinds)", () => {
    const all = KINDS.map((kind) => target(kind, kind, kind === "youtube" ? yt : null));
    const html = renderToStaticMarkup(<TargetPicker dict={en as Dict} state={{ status: "ok", list: all }} value={null} onChange={() => {}} costs={table(false)} />);
    const radios = courtTargets(all);
    expect(radios.length, "PREMISE: at least two court destinations").toBeGreaterThanOrEqual(2);
    expect(count(html, "md-cs-target")).toBe(radios.length);
    expect(count(html, COST), "every radio is costed without a pass").toBe(radios.length);
  });

  it("every locale (checked=3): the line is that locale's own sentence, never English", () => {
    let checked = 0;
    for (const lang of ["es", "fr", "nl"] as const) {
      const d = DICTS[lang]!;
      const words = t(d, "matchDay.courtStream.costPerMatch");
      expect(words, `${lang} is translated`).not.toBe(t(en as Dict, "matchDay.courtStream.costPerMatch"));
      const html = pick(table(true), d);
      expect(html, lang).toContain(words.replaceAll("'", "&#x27;"));
      expect(html, `${lang}: no English line`).not.toContain("Uses 1 Seazn credit per match");
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("PR 4 D3: the sheet hands the picker the table it was given (the seam, read off the sheet's own tree)", () => {
  const ctxOf = (streamCosts: StreamCostTable | undefined): MatchDayCtx => ({
    competitionId: "comp-1", orgSlug: "acme", compSlug: "summer", locale: "en", tz: "Europe/London", dict: en as Dict, scoreDict: publicEn as Dict,
    viewerPlan: "pro", readOnly: false, frozen: false, orgId: "org-1", streamCosts,
  });
  const find = (node: ReactNode, type: unknown): ReactElement | undefined => {
    if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean);
    if (!isValidElement(node)) return undefined;
    if (node.type === type) return node;
    return find((node.props as { children?: ReactNode }).children, type);
  };
  const sheet = (streamCosts: StreamCostTable | undefined) => {
    const island = renderIsland(CourtStreamSheet, { ctx: ctxOf(streamCosts), court: { court_id: "c-1", court_name: "Court 1" }, linkId: null, onClose: () => {}, onChanged: () => {} });
    const root = island.tree()[0]!;
    return find(root, TargetPicker);
  };

  it("the table on the ctx reaches the picker's `costs` untouched; no table on the ctx, none at the picker", () => {
    const withPass = table(true);
    const picker = sheet(withPass);
    expect(picker, "PREMISE: the picker is in the sheet's tree").toBeDefined();
    expect((picker!.props as { costs?: unknown }).costs).toBe(withPass);
    const bare = sheet(undefined);
    expect(bare, "PREMISE: still drawn").toBeDefined();
    expect((bare!.props as { costs?: unknown }).costs ?? null).toBeNull();
  });
});
