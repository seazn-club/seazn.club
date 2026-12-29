// Hall TV court screens, plan Task 10: the SEAM between the quick match home's "Show on a TV" island (`QuickMatchTv`) and the REAL doors it calls
// (AGENTS.md class 1: a seam is proven only by driving the real producer through the real consumer). The island's own suite
// (components/quick-match/__tests__/tv-sheet.test.tsx) runs against a fake server written beside it, and the doors' suite (route.test.ts) is driven by
// requests the TEST builds; either could agree with a wrong idea of the other. Here the island's own `fetch` calls (its URL, method, headers and body,
// exactly as it builds them) are handed to the real route handlers, the real usecase and real Postgres rows, and what the island shows afterwards
// is read against the table: the island's request shape is what the doors accept, and what the doors answer is what the island paints.
// Real Postgres required (CI runs it). Sport: not applicable (the island and the doors know no sport; the usecase suite sweeps the sports).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, trace: () => {}, fatal: () => {} };
  quiet.child = () => quiet;
  return { log: quiet };
});

import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { QuickMatchTv } from "@/components/quick-match/tv-sheet";
import { sql } from "@/lib/db";
import { routes } from "@/lib/routes";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import { POST as ensurePost } from "../route";
import { DELETE as revokeDelete, PATCH as switchPatch } from "../[linkId]/route";
import { POST as regeneratePost } from "../[linkId]/regenerate/route";

registerCourtViewRig();

const ORIGIN = "https://play.seazn.example";

/** The island's `fetch`, answered by the real handler for the URL it asked, as the browser would send it (same-origin). Counts what each door saw. */
function wireTo(token: string) {
  const seen: string[] = [];
  const fetchLike = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    headers.set("sec-fetch-site", "same-origin");
    const request = new Request(`https://test.local${url}`, { method, headers, body: init?.body ?? null });
    const parts = new URL(request.url).pathname.split("/").filter(Boolean); // q, <token>, tv, [id, [regenerate]]
    const params = { token: parts[1]!, linkId: parts[3] } as { token: string; linkId: string };
    const call = (door: string, run: () => Promise<Response>) => (seen.push(`${method} ${door}`), run());
    if (parts.length === 3 && method === "POST") return call("tv", () => ensurePost(request, { params: Promise.resolve(params) }));
    if (parts.length === 4 && method === "PATCH") return call("tv/:id", () => switchPatch(request, { params: Promise.resolve(params) }));
    if (parts.length === 4 && method === "DELETE") return call("tv/:id", () => revokeDelete(request, { params: Promise.resolve(params) }));
    if (parts.length === 5 && parts[4] === "regenerate" && method === "POST") return call("tv/:id/regenerate", () => regeneratePost(request, { params: Promise.resolve(params) }));
    throw new Error(`the island asked a door that does not exist: ${method} ${url}`);
  };
  return { fetchLike, seen, token };
}

const byId = (tree: ReactElement[], id: string) => tree.filter((el) => propsOf(el)["data-testid"] === id);
const click = (el: ReactElement) => (propsOf(el).onClick as () => unknown)();
async function flush() {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe.skipIf(!HAS_DB)("the Show on a TV island against the real doors", () => {
  it("tap, untick, regenerate, revoke, tap again: every request the island builds is accepted, and what it shows is what the table holds", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const rows = () =>
      sql<{ id: string; code: string; scoring_qr: boolean; revoked: boolean }[]>`
        select id, code, scoring_qr, (revoked_at is not null) as revoked from tv_links where quick_match_id = ${qm.id} order by created_at, id`;
    const wire = wireTo(token);
    vi.stubGlobal("window", { location: { origin: ORIGIN } });
    vi.stubGlobal("navigator", {});
    // A document as a browser has one: the island focuses through `getElementById` (review m2); nothing is in it here.
    vi.stubGlobal("document", { getElementById: () => null });
    vi.stubGlobal("fetch", wire.fetchLike);
    try {
      const island = renderIsland(QuickMatchTv, { base: routes.quickMatchTv(token), name: "Seam match" }, undefined, { hydrate: true });
      const one = (id: string) => {
        const hits = byId(island.tree(), id);
        expect(hits, `exactly one [data-testid=${id}]`).toHaveLength(1);
        return hits[0]!;
      };
      const shown = () => renderToStaticMarkup(one("qm-tv-url")).replace(/<[^>]+>/g, "");
      expect(await rows(), "premise: nothing until the tap").toHaveLength(0);

      // The first tap: the island's POST reaches the real tap door; the sheet shows the row's own code, ticked, because the table says ON.
      click(one("qm-tv-toggle"));
      await flush();
      let held = await rows();
      expect(held).toHaveLength(1);
      expect(held[0]!.scoring_qr, "the door made it ON").toBe(true);
      expect(shown()).toBe(`${new URL(ORIGIN).host}/tv/${held[0]!.code}`);
      expect(propsOf(one("qm-tv-scoring")).checked).toBe(true);
      expect(byId(island.tree(), "qm-tv-private")).toHaveLength(1);
      const first = held[0]!;

      // Untick: the island's PATCH body is what the door's schema accepts, and the row follows.
      (propsOf(one("qm-tv-scoring")).onChange as (e: { currentTarget: { checked: boolean } }) => unknown)({ currentTarget: { checked: false } });
      await flush();
      held = await rows();
      expect(held[0]).toMatchObject({ id: first.id, scoring_qr: false });
      expect(propsOf(one("qm-tv-scoring")).checked).toBe(false);
      expect(byId(island.tree(), "qm-tv-private")).toHaveLength(0);

      // Regenerate (asks first): a new code, the old one retired, the switch the guest left is kept.
      click(one("qm-tv-regenerate"));
      click(one("qm-tv-confirm-yes"));
      await flush();
      held = await rows();
      expect(held.map((r) => [r.id === first.id, r.revoked, r.scoring_qr])).toEqual([[true, true, false], [false, false, false]]);
      expect(shown()).toBe(`${new URL(ORIGIN).host}/tv/${held[1]!.code}`);
      expect(held[1]!.code).not.toBe(first.code);
      expect(propsOf(one("qm-tv-scoring")).checked).toBe(false);

      // Revoke (asks first): the row is revoked, the sheet closes.
      click(one("qm-tv-revoke"));
      click(one("qm-tv-confirm-yes"));
      await flush();
      held = await rows();
      expect(held.map((r) => r.revoked)).toEqual([true, true]);
      expect(byId(island.tree(), "qm-tv-sheet")).toHaveLength(0);

      // The next tap makes a NEW link, ON again, under a new code.
      click(one("qm-tv-toggle"));
      await flush();
      held = await rows();
      expect(held).toHaveLength(3);
      expect(held[2]).toMatchObject({ revoked: false, scoring_qr: true });
      expect([first.code, held[1]!.code]).not.toContain(held[2]!.code);
      expect(shown()).toBe(`${new URL(ORIGIN).host}/tv/${held[2]!.code}`);
      expect(propsOf(one("qm-tv-scoring")).checked).toBe(true);

      // Anti-vacuity: every door of the island was reached, in the order driven (five requests, four doors' shapes).
      expect(wire.seen).toEqual(["POST tv", "PATCH tv/:id", "POST tv/:id/regenerate", "DELETE tv/:id", "POST tv"]);
      expect(byId(island.tree(), "qm-tv-error"), "no request was refused").toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a home token the doors do not know is refused: the island says so and shows no address, and nothing is written", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const stranger = "qm_" + "x".repeat(43);
    const wire = wireTo(stranger);
    vi.stubGlobal("window", { location: { origin: ORIGIN } });
    vi.stubGlobal("navigator", {});
    // A document as a browser has one: the island focuses through `getElementById` (review m2); nothing is in it here.
    vi.stubGlobal("document", { getElementById: () => null });
    vi.stubGlobal("fetch", wire.fetchLike);
    try {
      const island = renderIsland(QuickMatchTv, { base: routes.quickMatchTv(stranger), name: "Nobody" }, undefined, { hydrate: true });
      click(byId(island.tree(), "qm-tv-toggle")[0]!);
      await flush();
      expect(wire.seen, "the door was reached (so the refusal is the door's)").toEqual(["POST tv"]);
      expect(byId(island.tree(), "qm-tv-error")).toHaveLength(1);
      expect(byId(island.tree(), "qm-tv-url")).toHaveLength(0);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from tv_links where quick_match_id = ${qm.id}`;
      expect(n).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
