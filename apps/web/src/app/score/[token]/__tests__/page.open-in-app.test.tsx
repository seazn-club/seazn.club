// Task 12 (owner 2026-12-06): "Open in app" on /score/{token}, the browser pad a TV scan or a shared link lands on.
// The anchor's href is a LIVE CREDENTIAL on a page that runs analytics (spec 2026-11-25 §5.5), so it must sit inside the
// block's own `ph-no-capture` element and nowhere else.
//
// Node has no DOM, so the chain is driven through the real components: the page -> the pad -> `OpenInAppRow` (with a
// stubbed `navigator`, read after hydration, as a browser does) -> `OpenInAppBlock`'s markup. The md breakpoint is CSS:
// here only the class is read; e2e/mobile/open-in-app-pad.spec.ts measures it in a browser.
// Sport: badminton - the row reads no sport (it is the chrome above the pad).
//
// The DB half (the real page handing the URL's token to the pad) needs Postgres; skipped without DATABASE_URL.
import { randomBytes as kekBytes, randomUUID } from "node:crypto";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import type { SideInfo, SportInfo } from "@/components/v2/fixture-console";
import { OpenInAppBlock, OpenInAppRow } from "@/components/v2/open-in-app";
import en from "@/dictionaries/en/ui.json";
import { sql } from "@/lib/db";
import { createCompetition } from "@/server/usecases/competitions";
import { createDeviceLink } from "@/server/usecases/device-links";
import { buildTemplateStages } from "@/lib/format-templates";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { fixturesOf, truthRig } from "@/server/usecases/__tests__/_americano-truth-rig";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import ScorePadPage from "../page";

// The pad's own clocks and reads: nothing here is about them, and an unmocked relative fetch would only throw later.
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: vi.fn(() => new Promise(() => {})),
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" as const }));
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));

const ORIGIN = "https://seazn.club";
const TOKEN = `dl_${"t".repeat(43)}`;
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";

const sport: SportInfo = { key: "badminton", config: {}, scorerLabel: "Umpire", positionGroups: [], roles: [], lineupSize: 2, benchMax: 1 };
const side = (id: string, name: string): SideInfo => ({ id, name, members: [], lineup: [] });
const START: PadEventIn = { id: "e1", seq: 1, type: "core.start", payload: {}, recorded_at: "2026-12-07T10:00:00.000Z", voids_event_id: null, device_link_id: "me" };

type Status = "scheduled" | "in_play" | "decided" | "finalized" | "cancelled";
function padProps(over: { stageKind?: string | null; status?: Status; tvScan?: boolean; initialViewOnly?: "finalized" | "cancelled" | "carried_forward" | null } = {}) {
  const status = over.status ?? "in_play";
  const decided = status === "decided" || status === "finalized";
  return {
    token: TOKEN,
    deviceLinkId: "me",
    fixture: { id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Tonight", division_name: "Pairs" },
    sport,
    home: side("h", "Ravi"),
    away: side("a", "Priya"),
    initialState: { status, last_seq: status === "scheduled" ? 0 : 1, summary: null, state: {}, outcome: decided ? { winner: "h" } : null },
    initialEvents: status === "scheduled" ? [] : [START],
    initialViewOnly: over.initialViewOnly ?? null,
    tvScan: over.tvScan ?? false,
    stageKind: over.stageKind ?? null,
  };
}

/** What a browser's address bar and agent say, with the release switch as asked. */
function onPhone(userAgent: string, flag: string = "1") {
  vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", flag);
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("window", { location: { origin: ORIGIN }, addEventListener() {}, removeEventListener() {} });
}

const rowsIn = (tree: ReactElement[]) => tree.filter((e) => e.type === OpenInAppRow);

/** The markup a browser ends with for one pad: the pad's own row element, driven through the real `OpenInAppRow` past
 *  hydration, then the real block drawn. Null: nothing is drawn. */
function drawn(props: ReturnType<typeof padProps>): string | null {
  const rows = rowsIn(renderIsland(DeviceScorePad, props).tree());
  expect(rows.length, "the pad mounts at most one row").toBeLessThanOrEqual(1);
  if (rows.length === 0) return null;
  const row = renderIsland(OpenInAppRow, propsOf(rows[0]!) as Parameters<typeof OpenInAppRow>[0], undefined, { hydrate: true }).tree();
  const block = row.find((e) => e.type === OpenInAppBlock);
  if (!block) return null;
  return renderToStaticMarkup(<OpenInAppBlock {...(propsOf(block) as unknown as Parameters<typeof OpenInAppBlock>[0])} />).replace(/^<link [^>]*\/>/, "");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Open in app on the browser pad", () => {
  it("an Android phone with the switch on gets the app link for THIS token: a plain anchor inside ph-no-capture, below md only, with nothing to scan", () => {
    onPhone(ANDROID);
    const html = drawn(padProps());
    expect(html, "the row is offered").not.toBeNull();
    const anchor = html!.match(/<a\b[^>]*data-testid="open-in-app"[^>]*>/)?.[0];
    expect(anchor).toContain(`href="${ORIGIN}/app/score#${TOKEN}"`);
    expect(anchor).toContain('rel="noreferrer"');
    expect(anchor).not.toContain("target=");
    expect(html).toContain(`>${en["openApp.button"]}</a>`);
    const root = html!.match(/^<div\b[^>]*class="([^"]*)"/)![1]!.split(/\s+/);
    expect(root).toContain("ph-no-capture");
    // The exact class: /md:hidden/ alone would also match inside max-md:hidden, the inversion.
    expect(root).toContain("md:hidden");
    // No QR sits beside this one: the phone holding the pad is the phone that would scan it.
    expect(html).not.toContain(en["openApp.orScan"]);
    // The credential is in the anchor and nowhere else in the block.
    expect(html!.split(TOKEN)).toHaveLength(2);
  });

  it.each([
    { why: "the release switch is off", agent: ANDROID, flag: "" },
    { why: "an iPhone", agent: IPHONE, flag: "1" },
    { why: "a desktop browser", agent: DESKTOP, flag: "1" },
  ])("nothing is drawn when $why (the Android case above draws it from the same pad)", ({ agent, flag }) => {
    onPhone(agent, flag);
    expect(drawn(padProps())).toBeNull();
  });

  it("every state of the pad: offered while the link can still score or correct, never once it cannot - counted", () => {
    onPhone(ANDROID);
    const cases: { what: string; props: ReturnType<typeof padProps>; offered: boolean }[] = [
      { what: "not started (the confirm card)", props: padProps({ status: "scheduled" }), offered: true },
      { what: "in play", props: padProps(), offered: true },
      { what: "in play, a screen's scan", props: padProps({ tvScan: true }), offered: true },
      { what: "decided, an organiser's link", props: padProps({ status: "decided" }), offered: true },
      // A screen's scan dies with the result: the app would only meet the dead link.
      { what: "decided, a screen's scan", props: padProps({ status: "decided", tvScan: true }), offered: false },
      { what: "finalized", props: padProps({ status: "finalized" }), offered: false },
      { what: "cancelled", props: padProps({ status: "cancelled" }), offered: false },
      { what: "view-only at load", props: padProps({ initialViewOnly: "carried_forward" }), offered: false },
    ];
    let checked = 0;
    for (const c of cases) {
      expect(drawn(c.props) !== null, c.what).toBe(c.offered);
      checked += 1;
    }
    expect(checked).toBe(8);
  });

  // Owner 2026-12-08: the app does not yet send `sides`, so after a redraw it could score for players it does not show. The stage kinds are the
  // format templates' own (a mexicano is the americano kind with its own mode), never typed here.
  it("an americano or mexicano match gets no app button; every other format keeps it - counted", () => {
    onPhone(ANDROID);
    const hidden = ["americano", "mexicano"];
    const formats = [...hidden, "league", "knockout", "swiss", "double_elim", "ladder"];
    let checked = 0;
    for (const format of formats) {
      const kind = buildTemplateStages(format, { qualified: 4, poolCount: 2, legs: 1, swissRounds: 5 } as never)[0]!.kind;
      expect(drawn(padProps({ stageKind: kind })) !== null, `${format} (${kind})`).toBe(!hidden.includes(format));
      expect(drawn(padProps({ stageKind: kind, status: "scheduled" })) !== null, `${format}, not started`).toBe(!hidden.includes(format));
      checked += 1;
    }
    expect(checked).toBe(7);
  });

  it("no element of the pad carries the token in an attribute a recorder reads; the row's href is the only place it is handed to markup", () => {
    onPhone(ANDROID);
    const tree = renderIsland(DeviceScorePad, padProps()).tree();
    const holds = (value: unknown) => typeof value === "string" && value.includes(TOKEN);
    const host = tree.filter((e) => typeof e.type === "string");
    expect(host.length, "premise: the walk saw the pad's elements").toBeGreaterThan(10);
    expect(host.filter((e) => Object.values(propsOf(e)).some(holds)).map((e) => e.type)).toEqual([]);
    // The pair: the same probe finds it where it is meant to be.
    const [row] = rowsIn(tree);
    expect(Object.values(propsOf(row!)).some(holds)).toBe(true);
  });
});

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const findPad = (node: ReactNode): ReactElement | undefined => walk(node).find((e) => isValidElement(e) && e.type === DeviceScorePad);

describe.skipIf(!HAS_DB)("the real page", () => {
  it("hands the URL's own token to the pad, and the pad's app link carries it", async () => {
    vi.stubEnv("DEVICE_LINK_KEK", kekBytes(32).toString("hex"));
    const m = builtinModules.find((x) => x.key === "badminton")!;
    const variant = Object.keys(m.variants)[0]!;
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: `App link ${suffix}`, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: `open-${suffix}`, sport_key: "badminton", variant_key: variant, config: m.variants[variant] as Record<string, unknown> });
    await createEntrants(auth, division.id, ["Ravi", "Priya"].map((display_name, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name, seed: i + 1, members: [] })) as never);
    const [stage] = await createStages(auth, division.id, [{ seq: 1, kind: "league", name: "League", config: {}, progression: null }] as never);
    await generateStageFixtures(auth, stage!.id);
    await startDivision(auth, division.id);
    const [fixture] = await sql<{ id: string }[]>`select id from fixtures where division_id = ${division.id} order by round_no, seq_in_round limit 1`;
    const { secret } = await createDeviceLink(auth, fixture!.id, "Court phone");

    const tree = (await ScorePadPage({ params: Promise.resolve({ token: secret }) })) as ReactElement;
    const pad = findPad(tree);
    expect(pad, "the page mounts the pad").toBeDefined();
    expect(propsOf(pad!).token).toBe(secret);

    onPhone(ANDROID);
    const html = drawn(propsOf(pad!) as unknown as ReturnType<typeof padProps>);
    expect(html).toContain(`href="${ORIGIN}/app/score#${secret}"`);
  });

  it.each(["americano", "mexicano"] as const)("hands the pad its stage's kind, so a real %s match offers no app link", async (mode) => {
    vi.stubEnv("DEVICE_LINK_KEK", kekBytes(32).toString("hex"));
    const r = await truthRig({ mode, players: 8 });
    const [fixture] = await fixturesOf(r.stageId);
    const { secret } = await createDeviceLink(r.auth, fixture!.id, "Court phone");

    const pad = findPad((await ScorePadPage({ params: Promise.resolve({ token: secret }) })) as ReactElement);
    expect(pad, "the page mounts the pad").toBeDefined();
    expect(propsOf(pad!).stageKind).toBe("americano");

    onPhone(ANDROID);
    expect(drawn(propsOf(pad!) as unknown as ReturnType<typeof padProps>)).toBeNull();
  });
});
