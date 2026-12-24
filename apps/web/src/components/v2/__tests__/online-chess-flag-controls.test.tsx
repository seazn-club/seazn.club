// T20 — the organiser and player controls that START online chess are not rendered (never rendered-and-disabled)
// unless the club is offered online chess (the PostHog flag `online-chess`). The flag is asked on the server, by the
// page; these islands take its answer as a prop. Driven through the REAL components with the hook harness (no DOM
// in this workspace): the element tree includes what a collapsed Group holds, so a control inside one is still seen.
//
//  - an online division: the size on the Division rules strip and the camera Group in Settings (chess only — sport gate unchanged);
//  - the needs-a-result queue: T16 removed its "Resend link" (the server refuses an invite for every held board, 409
//    BOARD_HELD), so it takes no flag at all — every control left on it FINISHES a board;
//  - the Lichess card: its link names the club (the start route asks that club's flag).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { plural as pluralRuntime, t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));
const net = vi.hoisted(() => ({ calls: [] as { url: string; json?: unknown }[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: async (url: string, options?: { json?: unknown }) => {
      net.calls.push({ url, json: options?.json });
      return {};
    },
  };
});
// The card reads its copy through useT, which needs a provider; the REAL English translator, as the stepper's
// interaction test does. useMsg (division settings, queue) falls back to the English catalog by itself.
const EN_UI: Dict = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "..", "dictionaries", "en", "ui.json"), "utf8"),
) as Dict;
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  return {
    ...actual,
    useT: () => (key: string, vars?: Record<string, string | number>) => tRuntime(EN_UI, key, vars),
    // T16: the queue reads plurals and the locale through the arbiter's shared formatter.
    usePlural: () => (key: string, count: number, vars?: Record<string, string | number>) => pluralRuntime(EN_UI, key, count, "en", vars),
    useLocale: () => "en",
  };
});

import { DivisionSettings } from "@/components/v2/division-settings";
import { OnlineSizeSelect } from "@/components/v2/online-chess/size-select";
import { DivisionRulesStrip, expandRules, stripPropsOf } from "./_rules-strip";
import { ExternalPlayNeedsResultQueue } from "@/components/v2/external-play-needs-result-queue";
import { LichessLinkCard } from "@/components/lichess-link-card";
import { engineEntrantKinds } from "@/lib/__tests__/_engine-entrant-kinds";

type SettingsProps = Parameters<typeof DivisionSettings>[0];
function settingsProps(sportKey: string, config: Record<string, unknown>, onlineChessOffered: boolean): SettingsProps {
  return {
    division: {
      id: "d1",
      name: "Open",
      sport_key: sportKey,
      variant_key: sportKey === "boardgame" ? "classical" : "standard",
      config,
      logo_url: null,
      logo_storage_path: null,
      camera_policy: null,
      inherited_camera_policy: "off",
    },
    orgId: "org1",
    variants: [{ key: sportKey === "boardgame" ? "classical" : "standard", name: "Standard" }],
    lockedFields: [],
    canEdit: true,
    divisionPathPrefix: "/o/org/c/comp/d/",
    fixturesHref: "/o/org/c/comp/d/div/fixtures",
    embed: null,
    danger: null,
    autoPosts: false,
    canAutoPost: true,
    showSeeds: true,
    viewerPlan: "community",
    onlineChessOffered,
  } as SettingsProps;
}
const byTestId = (tree: ReactElement[], id: string) => tree.filter((n) => propsOf(n)["data-testid"] === id);
/** The size is on the Division rules strip (Fixtures tab), with the match rules; the camera is in Settings. */
const strip = (sportKey: string, config: Record<string, unknown>, onlineChessOffered: boolean) =>
  renderIsland(
    DivisionRulesStrip,
    stripPropsOf(settingsProps(sportKey, config, onlineChessOffered) as unknown as Parameters<typeof stripPropsOf>[0], {
      onlinePackage: {
        planCap: null, held: 0, rounds: 0, cameras: false, creditsPer16: 2, balance: 0, buyMoreHref: "/x",
        stored: { size: 16, paid: null, frozen: false }, receipt: null, buy: { orgId: "org1", currency: "gbp" },
      },
    }),
    expandRules,
  );
const sizeSelects = (tree: ReactElement[]) => tree.filter((n) => n.type === OnlineSizeSelect);
const SAVE_RULES = "Save match rules";

beforeEach(() => {
  net.calls.length = 0;
});

describe("an online division's controls follow the club's flag", () => {
  const ONLINE = { variant: "classical", onlinePlay: "lichess", clock: { base: 600, increment: 5 } };

  it("chess, flag ON: the size select and the camera control render; flag OFF: neither does", () => {
    let checked = 0;
    for (const offered of [true, false]) {
      const tree = renderIsland(DivisionSettings, settingsProps("boardgame", ONLINE, offered)).tree();
      const rules = strip("boardgame", ONLINE, offered).tree();
      // Anti-vacuity: the panel's other controls are in the same tree, so an absence is the gate's doing.
      expect(rules.some((n) => n.type === "button" && textOf(n).trim() === SAVE_RULES), `offered ${offered}`).toBe(true);
      const want = offered ? 1 : 0;
      expect(sizeSelects(rules), `offered ${offered}: size select`).toHaveLength(want);
      expect(byTestId(tree, "division-camera-policy"), `offered ${offered}: camera select`).toHaveLength(want);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("another sport never shows them, whatever its config says (the sport gate is unchanged)", () => {
    const tree = renderIsland(DivisionSettings, settingsProps("football", { onlinePlay: "lichess" }, true)).tree();
    const rules = strip("football", { onlinePlay: "lichess" }, true).tree();
    expect(rules.some((n) => n.type === "button" && textOf(n).trim() === SAVE_RULES)).toBe(true);
    expect(sizeSelects(rules)).toHaveLength(0);
    expect(byTestId(tree, "division-camera-policy")).toHaveLength(0);
  });

  it("flag OFF on an online division: saving the match rules keeps it online", async () => {
    const island = strip("boardgame", ONLINE, false);
    const save = island.tree().find((n) => n.type === "button" && textOf(n).trim() === SAVE_RULES);
    // Mount-time reads (tag suggestions) go through the same client; only the division PATCH is the save.
    const saves = () => net.calls.filter((c) => c.url === "/api/v1/divisions/d1");
    expect(saves(), "premise: nothing saved yet").toHaveLength(0);
    (propsOf(save!).onClick as () => void)();
    await vi.waitFor(() => expect(saves()).toHaveLength(1));
    expect((saves()[0]!.json as { config: Record<string, unknown> }).config.onlinePlay).toBe("lichess");
  });
});

describe("the Division rules card's format chip states that the division plays online (canvas SettingsPhone; FMT5: was Settings › Format's summary)", () => {
  const chipText = (config: Record<string, unknown>, offered: boolean, locked: boolean, sportKey = "boardgame") => {
    const base = stripPropsOf(settingsProps(sportKey, config, offered) as unknown as Parameters<typeof stripPropsOf>[0]);
    const format = {
      divisionId: "d1",
      sportKey,
      stages: [{ name: "Swiss", kind: "swiss", config: { rounds: 5 }, progression: null }],
      offer: ["swiss", "league"],
      entrantKinds: engineEntrantKinds(sportKey),
      templateLocks: {},
      carryAllowed: true,
      viewerPlan: "community" as const,
      entrants: 8,
      places: 4,
      matchMinutes: 60,
      locked,
      canEdit: true,
    };
    const chips = renderIsland(DivisionRulesStrip, { ...base, format }, expandRules).tree().filter((n) => propsOf(n)["data-testid"] === "division-rules-format-chip");
    expect(chips, "the chip renders once").toHaveLength(1);
    return textOf(chips[0]!);
  };
  it("online ⇒ '· online on Lichess', locked or not and whatever the flag (a fact, not a control); off ⇒ absent; another sport never", () => {
    const ON = EN_UI["divset.onlinePlay.summaryOn"]!;
    let checked = 0;
    for (const offered of [true, false]) {
      for (const locked of [false, true]) {
        expect(chipText({ variant: "classical", onlinePlay: "lichess" }, offered, locked), `offered ${offered}, locked ${locked}`).toContain(` · ${ON}`);
        expect(chipText({ variant: "classical", onlinePlay: "off" }, offered, locked), `off: offered ${offered}, locked ${locked}`).not.toContain(ON);
        expect(chipText({ onlinePlay: "lichess" }, offered, locked, "badminton"), `badminton: offered ${offered}`).not.toContain(ON);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });
});

describe("needs-a-result queue: nothing on it starts play, so it takes no flag", () => {
  const ROW = {
    fixtureId: "f1",
    homeName: "Ann",
    awayName: "Bo",
    reason: "aborted" as const,
    whiteSide: "home" as const,
    revokedSeat: null,
    roundNo: 1,
    boardNo: 3,
    stageName: "League",
    canResync: true,
    seated: false,
    noResultOffer: { kind: "void" as const },
    tiebreakOwed: false,
    owed: null,
    gameRuns: false,
    drawGoesOn: false,
  };
  it("no Resend at all; the four settle buttons and Resync — the controls that FINISH a board", () => {
    const tree = renderIsland(ExternalPlayNeedsResultQueue, { held: [ROW], flagged: [], ownFlagged: 0, venueTz: "UTC", orgSlug: "o", compSlug: "c" }).tree();
    expect(byTestId(tree, "external-play-resend")).toHaveLength(0);
    const resolves = new Set(tree.filter((n) => String(propsOf(n)["data-testid"] ?? "").startsWith("external-play-resolve-")));
    expect(resolves.size, "resolving finishes a board").toBe(4);
    expect(new Set(byTestId(tree, "external-play-resync")).size).toBe(1);
  });
});

// Owner 2026-11-18: the card is shown to every signed-in player and its link is the player's own — it names no club,
// so no club's flag (and no club at all) is needed to offer it.
describe("the Lichess card: its link names no club", () => {
  it("not linked: one link, to the start route with no club, returning to the account tab", () => {
    const tree = renderIsland(LichessLinkCard, { linkedUsername: null, configured: true }).tree();
    const links = byTestId(tree, "lichess-link");
    expect(links).toHaveLength(1);
    // Typed from the route's contract, not built with the helper: no org, just the same-origin next.
    expect(propsOf(links[0]!).href).toBe("/api/auth/lichess?next=%2Fsettings%3Ftab%3Daccount");
  });

  it("linked: no link at all, the unlink control instead", () => {
    const tree = renderIsland(LichessLinkCard, { linkedUsername: "Magnus", configured: true }).tree();
    expect(byTestId(tree, "lichess-link")).toHaveLength(0);
    expect(byTestId(tree, "lichess-relink"), "a grant that plays needs no re-link").toHaveLength(0);
    expect(byTestId(tree, "lichess-unlink")).toHaveLength(1);
  });

  it("from /me: the start returns to /me, not the account tab", () => {
    const tree = renderIsland(LichessLinkCard, { linkedUsername: null, configured: true, next: "/me" }).tree();
    expect(propsOf(byTestId(tree, "lichess-link")[0]!).href).toBe("/api/auth/lichess?next=%2Fme");
  });

  it("linked with a grant that cannot play: the sentence, a re-link, and unlink", () => {
    const tree = renderIsland(LichessLinkCard, { linkedUsername: "Magnus", configured: true, needsReconsent: true }).tree();
    expect(tree.some((n) => textOf(n).includes(String(EN_UI["settings.account.lichess.reconsentRequired"])))).toBe(true);
    const relink = byTestId(tree, "lichess-relink");
    expect(new Set(relink).size).toBe(1);
    expect(propsOf(relink[0]!).href).toBe("/api/auth/lichess?next=%2Fsettings%3Ftab%3Daccount");
    expect(textOf(relink[0]!)).toBe(EN_UI["settings.account.lichess.consent.cta"]);
    expect(byTestId(tree, "lichess-unlink").length).toBeGreaterThan(0);
  });

  it("not configured on this server: the card says so and offers no link, linked or not", () => {
    for (const linkedUsername of [null, "Magnus"]) {
      const tree = renderIsland(LichessLinkCard, { linkedUsername, configured: false, needsReconsent: linkedUsername !== null }).tree();
      expect(byTestId(tree, "lichess-not-configured"), String(linkedUsername)).toHaveLength(1);
      expect(byTestId(tree, "lichess-link"), String(linkedUsername)).toHaveLength(0);
      expect(byTestId(tree, "lichess-relink"), String(linkedUsername)).toHaveLength(0);
    }
  });
});
