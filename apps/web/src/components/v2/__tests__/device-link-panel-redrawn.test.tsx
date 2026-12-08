// W7a app PR B, staging check 2026-12-08 (stg-revoke-check.md): a Remote scoring panel opened BEFORE a mexicano redraw. The redraw deletes the
// match the panel names and moves its link to the new match on the same court (`placeDeviceLinks`); Revoke and Revoke & reissue follow the link
// there (`redrawnAway`) and answer with the row, whose `fixture_id` is the NEW match. The panel used to ignore that and re-read the OLD match,
// whose 404 `refresh()` swallowed, so it kept "A scoring link is live" after a Revoke and painted the reissued link's QR under the OLD players.
//
// What this file pins, through the REAL component under `renderIsland` (apps/web vitest has no DOM), in both mounts — the match page's full
// panel (embedded in the console) and Match Day's compact one, open and hidden to its row:
//   1. A reply that names another match: the panel says the players have changed (the scoring screens' own words, `pad.playersChanged`), shows
//      no QR, no pad URL, no live line and no control, and asks its host to load the new match (the match page's PlayersChangedGate through
//      `useReportPlayersChanged`, Match Day's `onChanged`).
//   2. The match on screen is gone (a 404 on the panel's own read, or on Show QR / Copy link): the live state goes, the panel says so
//      (`dlink.error.notFound`) with no control left, and the host is asked to load what replaced it.
//   3. The positive pair: on a match that stands, the same replies leave the panel as it always was, and nobody is asked to reload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { DeviceLinkPanel } from "@/components/v2/device-link-panel";
import { SeaznQrImage } from "@/components/v2/seazn-qr-image";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { messages } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";

type Row = { id: string; fixture_id: string; label: null; expires_at: null; created_at: string; revoked_at: string | null };

const api = vi.hoisted(() => ({
  /** The match the live link is on now: "f1" (the one on screen) until a redraw moves it to "f2". */
  linkOn: "f1",
  /** The match on screen was deleted (a redraw): every read of it, and Show QR's ensure, answer 404. */
  gone: false,
  /** Does the server's reply carry `fixture_id`? (An older server, during a deploy, may not.) */
  repliesNameMatch: true,
  revoked: false,
  calls: [] as string[],
}));

const gate = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock("@/components/v2/players-changed-gate", () => ({ useReportPlayersChanged: () => gate.report }));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  const row = (id: string): Row => ({
    id,
    fixture_id: api.linkOn,
    label: null,
    expires_at: null,
    created_at: "2026-12-08T09:00:00.000Z",
    revoked_at: null,
  });
  const reply = <T extends object>(r: T) => {
    if (api.repliesNameMatch) return r;
    const rest: Record<string, unknown> = { ...(r as Record<string, unknown>) };
    delete rest.fixture_id;
    return rest;
  };
  const notFound = () => new actual.ApiV1Error("fixture not found", 404, "NOT_FOUND");
  return {
    ...actual, // ApiV1Error stays the REAL class: the panel branches on `instanceof`.
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      const method = options?.method ?? "GET";
      api.calls.push(`${method} ${url}`);
      if (method === "GET" && url === "/api/v1/fixtures/f1/device-links") {
        if (api.gone) throw notFound();
        return api.revoked ? null : reply(row("l1"));
      }
      if (method === "POST" && url === "/api/v1/fixtures/f1/device-links") {
        if (api.gone) throw notFound();
        return reply({ ...row("l1"), secret: "dl_old_secret" });
      }
      // The server follows the named link to the match a redraw moved it to (createDeviceLink's `linkId`).
      if (method === "POST" && url === "/api/v1/fixtures/f1/device-links/reissue") {
        api.revoked = true;
        return reply({ ...row("l2"), secret: "dl_reissued_secret" });
      }
      if (method === "DELETE" && url === "/api/v1/fixtures/f1/device-links/l1") {
        api.revoked = true;
        return reply({ ...row("l1"), revoked_at: "2026-12-08T09:05:00.000Z" });
      }
      throw new Error(`device-link-panel-redrawn.test.tsx's apiV1 double has no case for ${method} ${url}`);
    }),
  };
});

const seaznQr = vi.hoisted(() => ({
  renderSeaznQr: vi.fn<(text: string) => Promise<{ src: string; modules: number }>>(async () => ({ src: "data:image/svg+xml;charset=utf-8,DLINK", modules: 57 })),
}));
vi.mock("@/lib/seazn-qr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/seazn-qr")>()),
  renderSeaznQr: seaznQr.renderSeaznQr,
}));

const ORIGIN = "https://stg.example";
const t = (key: Parameters<typeof tRuntime>[1], vars?: Record<string, string | number>) => tRuntime(messages, key, vars);

/** Settle every await in a handler's chain (each lands on its own macrotask turn). */
async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
const byTestId = (tree: ReactElement[], id: string) => tree.find((el) => propsOf(el)["data-testid"] === id);
const click = (el: ReactElement | undefined) => {
  if (el === undefined) throw new Error("the control to click did not render");
  (propsOf(el).onClick as () => void)();
};
const qr = (tree: ReactElement[]) => tree.find((el) => el.type === SeaznQrImage);
/** Every control the panel offers. A panel about a match that is no longer there offers none. */
const LINK_CONTROLS = [
  "device-link-show",
  "device-link-revoke",
  "device-link-reissue",
  "device-link-revoke-now",
  "device-link-copy",
  "device-link-url",
  "device-link-row-show",
  "device-link-row-copy",
  "device-link-row-create",
  "device-link-mint",
] as const;

/** The two mounts (the match page's console, Match Day's court) and Match Day's row. Every case runs in each. */
const onChanged = vi.fn();
const MOUNTS = [
  { label: "match page (console, embedded)", props: { fixtureId: "f1", sportKey: "badminton", stageKind: "americano", embedded: true } },
  {
    label: "Match Day (compact, open)",
    props: {
      fixtureId: "f1",
      sportKey: "badminton",
      stageKind: "americano",
      embedded: true,
      compact: true,
      onChanged,
      hide: { storageKey: "md-scorer:c1", heading: "Remote scoring", initiallyOpen: true, followLink: false },
    },
  },
] as const;

/** The "More" fold's controls render into the tree folded, so their absence here is real either way. */
function expectNoLinkState(tree: ReactElement[], text: string, label: string) {
  for (const id of LINK_CONTROLS) expect(byTestId(tree, id), `${label}: no ${id}`).toBeUndefined();
  expect(qr(tree), `${label}: no QR`).toBeUndefined();
  expect(text, `${label}: no live line`).not.toContain(t("dlink.liveUntilOver"));
  expect(text, `${label}: no pad URL`).not.toContain("/score/");
}

beforeEach(() => {
  api.linkOn = "f1";
  api.gone = false;
  api.repliesNameMatch = true;
  api.revoked = false;
  api.calls = [];
  gate.report.mockClear();
  onChanged.mockClear();
  seaznQr.renderSeaznQr.mockClear();
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    location: { origin: ORIGIN },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
});
afterEach(() => vi.unstubAllGlobals());

/** The redraw, from another tab, while the panel is open: the match on screen is deleted and its link moved to "f2". */
function redraw() {
  api.gone = true;
  api.linkOn = "f2";
}

describe("a panel opened before a redraw — the link moved to the new match", () => {
  it("precondition: the live line's wording is the sealed link's (so its absence below means something)", async () => {
    const island = renderIsland(DeviceLinkPanel, MOUNTS[0].props);
    await flush();
    expect(island.text()).toContain(t("dlink.liveUntilOver"));
  });

  for (const mount of MOUNTS) {
    it(`${mount.label}: Revoke — says the players changed, keeps no 'link is live', and asks the host to load the new match`, async () => {
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      expect(byTestId(island.tree(), "device-link-revoke"), "precondition: the live line").toBeDefined();
      redraw();
      click(byTestId(island.tree(), "device-link-revoke"));
      click(byTestId(island.tree(), "device-link-revoke-confirm"));
      await flush();

      expect(api.calls).toContain("DELETE /api/v1/fixtures/f1/device-links/l1");
      const tree = island.tree();
      expect(byTestId(tree, "device-link-players-changed"), "the panel says why it shows nothing").toBeDefined();
      expect(island.text()).toContain(t("pad.playersChanged"));
      expectNoLinkState(tree, island.text(), mount.label);
      expect(gate.report, "the match page's gate is asked to load the new players").toHaveBeenCalledWith({ lost: false });
      if ("onChanged" in mount.props) expect(onChanged, "Match Day re-reads the court").toHaveBeenCalled();
    });

    it(`${mount.label}: Revoke & reissue — never paints the new QR under the old players`, async () => {
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      redraw();
      click(byTestId(island.tree(), "device-link-reissue"));
      click(byTestId(island.tree(), "device-link-reissue-confirm"));
      await flush();

      expect(api.calls).toContain("POST /api/v1/fixtures/f1/device-links/reissue");
      const tree = island.tree();
      expect(byTestId(tree, "device-link-players-changed")).toBeDefined();
      expect(island.text()).toContain(t("pad.playersChanged"));
      expectNoLinkState(tree, island.text(), mount.label);
      expect(island.text(), "the reissued secret is nowhere on the old screen").not.toContain("dl_reissued_secret");
      expect(seaznQr.renderSeaznQr, "no QR was even drawn for it").not.toHaveBeenCalled();
      expect(gate.report).toHaveBeenCalledWith({ lost: false });
      if ("onChanged" in mount.props) expect(onChanged).toHaveBeenCalled();
    });

    it(`${mount.label}: a reply without fixture_id (an older server) still drops the live state, off the re-read's 404`, async () => {
      api.repliesNameMatch = false;
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      redraw();
      click(byTestId(island.tree(), "device-link-revoke"));
      click(byTestId(island.tree(), "device-link-revoke-confirm"));
      await flush();

      const tree = island.tree();
      expect(byTestId(tree, "device-link-gone")).toBeDefined();
      expect(island.text()).toContain(t("dlink.error.notFound"));
      expectNoLinkState(tree, island.text(), mount.label);
      expect(gate.report).toHaveBeenCalledWith({ lost: false, gone: true });
    });

    it(`${mount.label}: Show QR on the deleted match — no live line or buttons left beside the refusal`, async () => {
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      redraw();
      click(byTestId(island.tree(), "device-link-show"));
      await flush();

      const tree = island.tree();
      expect(byTestId(tree, "device-link-gone")).toBeDefined();
      expect(island.text()).toContain(t("dlink.error.notFound"));
      expectNoLinkState(tree, island.text(), mount.label);
      expect(gate.report).toHaveBeenCalledWith({ lost: false, gone: true });
      if ("onChanged" in mount.props) expect(onChanged).toHaveBeenCalled();
    });

    it(`${mount.label}: on a match that stands, Revoke is what it always was — Create is back, nobody reloads`, async () => {
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      click(byTestId(island.tree(), "device-link-revoke"));
      click(byTestId(island.tree(), "device-link-revoke-confirm"));
      await flush();

      const tree = island.tree();
      expect(byTestId(tree, "device-link-mint"), "Create is back").toBeDefined();
      expect(byTestId(tree, "device-link-players-changed")).toBeUndefined();
      expect(byTestId(tree, "device-link-gone")).toBeUndefined();
      expect(gate.report).not.toHaveBeenCalled();
    });

    it(`${mount.label}: on a match that stands, Revoke & reissue shows the new QR, and nobody reloads`, async () => {
      const island = renderIsland(DeviceLinkPanel, mount.props);
      await flush();
      click(byTestId(island.tree(), "device-link-reissue"));
      click(byTestId(island.tree(), "device-link-reissue-confirm"));
      await flush();

      expect(qr(island.tree()), "the reissued QR").toBeDefined();
      expect(seaznQr.renderSeaznQr).toHaveBeenCalledWith(`${ORIGIN}/score/dl_reissued_secret`);
      expect(byTestId(island.tree(), "device-link-players-changed")).toBeUndefined();
      expect(gate.report).not.toHaveBeenCalled();
    });
  }
});

describe("Match Day's hidden row on a match a redraw deleted", () => {
  const ROW = { ...MOUNTS[1].props, hide: { ...MOUNTS[1].props.hide, initiallyOpen: false } };

  it("Copy link — the row keeps the court's heading and offers no Show QR or Copy for the old match", async () => {
    const island = renderIsland(DeviceLinkPanel, ROW);
    await flush();
    expect(byTestId(island.tree(), "device-link-row-copy"), "precondition: the hidden row").toBeDefined();
    redraw();
    click(byTestId(island.tree(), "device-link-row-copy"));
    await flush();

    const tree = island.tree();
    expect(byTestId(tree, "device-link-gone")).toBeDefined();
    expect(island.text(), "the host's heading stays").toContain("Remote scoring");
    expectNoLinkState(tree, island.text(), "hidden row");
    expect(onChanged, "Match Day re-reads the court").toHaveBeenCalled();
  });

  it("the first read of a match already deleted claims no link and offers nothing to make one for it", async () => {
    redraw();
    const island = renderIsland(DeviceLinkPanel, ROW);
    await flush();
    const tree = island.tree();
    expect(byTestId(tree, "device-link-gone")).toBeDefined();
    expectNoLinkState(tree, island.text(), "first read");
    expect(island.text(), "a row that says only 'gone' still says whose panel it is").toContain("Remote scoring");
    expect(island.text()).toContain(t("dlink.error.notFound"));
  });
});
