// The two signed-in screens (`/slideshow/competitions/{id}` and `/slideshow/divisions/{id}`): what each page hands the channel (hall TV
// slideshow, Task 8). The old board's page-level cases were its props (`liveHref`, `realtime`, `competitionId`) and its SSR token half;
// the channel keeps both claims in new places: the cadence in the `page` feed, the competition in the data it was handed, and the
// division door's token in no prop and no HTML.
//
// The page's data seams are stubbed (auth, the competition and division reads, the channel read, the entitlement); the channel's
// own screen is REAL: the SSR half renders the page's own element, and the positive pair mounts it with effects and watches the
// client take the token from a stubbed door. No sport rules: `signedInChannel` is the Task 3 read, tested where it lives.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const rt = vi.hoisted(() => {
  const log: string[] = [];
  const client = {
    realtime: { setAuth: async (token: string) => void log.push(`setAuth ${token}`) },
    channel: (name: string) => {
      log.push(`channel ${name}`);
      const ch = { on: () => ch, subscribe: (cb: (s: string) => void) => (cb("SUBSCRIBED"), ch), unsubscribe: async () => "ok" };
      return ch;
    },
  };
  return { log, client };
});
vi.mock("@/lib/supabase-browser", () => ({ realtimeClient: () => rt.client }));

const seams = vi.hoisted(() => ({
  requireResourcePageAuth: vi.fn(),
  getCompetition: vi.fn(),
  getDivision: vi.fn(),
  signedInChannel: vi.fn(),
  hasFeature: vi.fn(),
}));
vi.mock("@/server/page-auth", () => ({ requireResourcePageAuth: seams.requireResourcePageAuth }));
vi.mock("@/server/usecases/competitions", () => ({ getCompetition: seams.getCompetition }));
vi.mock("@/server/usecases/divisions", () => ({ getDivision: seams.getDivision }));
vi.mock("@/server/tv/channel/view", () => ({ signedInChannel: seams.signedInChannel }));
vi.mock("@/lib/entitlements", () => ({ hasFeature: seams.hasFeature }));

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { _resetDivisionRealtimeAuth, _setDivisionAuthRandom } from "@/lib/division-realtime-auth";
import { routes } from "@/lib/routes";
import { channelWords } from "@/server/slideshow-labels";
import { ChannelScreen, PageFedChannel, type ChannelScreenProps, type PageFedProps } from "@/components/tv/channel/channel-screen";
import { PAGE_IDLE_MS, PAGE_LIVE_MS, SAFETY_READ_MS } from "@/components/tv/channel/channel-clock";
import { channel, deck, table } from "@/components/tv/channel/__tests__/_data";
import CompetitionSlideshowPage from "../competitions/[id]/page";
import DivisionSlideshowPage from "../divisions/[id]/page";

const COMP = "c-0001";
const D1 = "d-0001";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwdWJsaWMtY29tcGV0aXRpb24ifQ.SENTINEL-signature";
const JWT_SHAPE = /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+/;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const door = { calls: [] as string[] };

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-08T10:00:00.000Z") });
  vi.clearAllMocks();
  door.calls = [];
  seams.requireResourcePageAuth.mockResolvedValue({ auth: { orgId: "o1", userId: "u1" }, org: { slug: "riverside" } });
  seams.getCompetition.mockResolvedValue({ id: COMP, name: "Autumn Cup", slug: "autumn-cup", branding: null });
  seams.getDivision.mockResolvedValue({ id: D1, competition_id: COMP, name: "Open", slug: "open" });
  // The read answers with the data of what it was ASKED for, so a page that asked for the wrong one shows in what the screen is handed.
  seams.signedInChannel.mockImplementation(async (_auth: unknown, target: { competitionId: string; divisionId?: string }) =>
    channel([deck(target.divisionId ?? D1, [table("s1")])], [], { competitionId: target.competitionId }),
  );
  seams.hasFeature.mockResolvedValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Page = { type: unknown; props: ChannelScreenProps };
const competitionPage = async () => (await CompetitionSlideshowPage({ params: Promise.resolve({ id: COMP }) })) as unknown as Page;
const divisionPage = async () => (await DivisionSlideshowPage({ params: Promise.resolve({ id: D1 }) })) as unknown as Page;
const PAGES = [
  { name: "competition", render: competitionPage, target: { competitionId: COMP }, href: routes.competition("riverside", "autumn-cup") },
  { name: "division", render: divisionPage, target: { competitionId: COMP, divisionId: D1 }, href: routes.division("riverside", "autumn-cup", "open") },
] as const;

describe.each(PAGES)("the $name screen hands the channel its address, its words and its cadence", ({ render, target, href }) => {
  it("is the channel's own screen, asked for exactly what its address names, and goes back to its console page (the phone card too)", async () => {
    const page = await render();
    expect(page.type).toBe(ChannelScreen);
    expect(seams.signedInChannel.mock.calls.map(([, asked]) => asked), "the one read, for this address").toEqual([target]);
    // The data the screen shows is the read's, for the competition the door is asked about.
    expect(page.props.data.competitionId).toBe(COMP);
    // The organiser's screen counts the match's time and keeps the English it always showed; a console page is where it goes back to,
    // because a private competition's public hub would 404.
    expect(page.props.matchTime).toBe(true);
    expect(page.props.words).toEqual(channelWords("en"));
    expect(page.props.chrome).toEqual(channelWords("en").kiosk);
    expect(page.props.backHref).toBe(href);
    expect(page.props.liveHref).toBe(href);
    expect(href, "anti-vacuity: a real console path").toMatch(/^\/o\/riverside\/c\/autumn-cup/);
  });

  it("refreshes on push where the organisation has it, with a slow safety read behind; otherwise 5 s in play and 10 s idle", async () => {
    seams.hasFeature.mockResolvedValue(true);
    const pushed = await render();
    expect(pushed.props.feed).toEqual({ kind: "page", realtime: true, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS });
    seams.hasFeature.mockResolvedValue(false);
    const polled = await render();
    expect(polled.props.feed).toEqual({ kind: "page", realtime: false, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS });
    // The entitlement is asked about THIS competition (an Event Pass lifts one competition), never the organisation alone.
    expect(seams.hasFeature.mock.calls.map(([, key, scope]) => [key, scope])).toEqual([["realtime", COMP], ["realtime", COMP]]);
    expect([PAGE_LIVE_MS, PAGE_IDLE_MS, SAFETY_READ_MS]).toEqual([5_000, 10_000, 60_000]);
  });
});

// The JWT is a credential (spec §1 "Security"): never in SSR HTML or props. Ported from the old board's realtime suite.
describe("the signed-in screens: the division door's token is in no props and no HTML", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("fetch", async (input: unknown) => {
      door.calls.push(String(input));
      return new Response(JSON.stringify({ ok: true, data: { token: TOKEN, divisionIds: [D1], expiresAt: 0, url: "u", apikey: "k" } }), { status: 200 });
    });
    _resetDivisionRealtimeAuth();
    _setDivisionAuthRandom(() => 0.5);
    rt.log.length = 0;
  });
  afterEach(() => _resetDivisionRealtimeAuth());

  it.each(PAGES)("$name: neither the page's props nor its HTML carry a token, and the server never asked the door", async ({ render }) => {
    const page = await render();
    expect(page.props.feed).toMatchObject({ realtime: true });
    const serialised = JSON.stringify(page.props);
    const html = renderToStaticMarkup(page as never);
    expect(html.length).toBeGreaterThan(0);
    for (const [name, text] of [["props", serialised], ["html", html]] as const) {
      expect(text, `${name} carries the token`).not.toContain("SENTINEL");
      expect(JWT_SHAPE.test(text), `${name} carries a JWT`).toBe(false);
    }
    // The server never asked the door: the token is the browser's to fetch.
    expect(door.calls).toEqual([]);
  });

  it.each(PAGES)("$name (positive pair): the page's own props, mounted with effects, ask the door for this competition and the client takes the token, and still no rendered output carries it", async ({ render }) => {
    const prior = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
    try {
      const page = await render();
      // `ChannelScreen` is only the switch between the two feeds; the page feed's own screen is what runs the door.
      expect(page.props.feed.kind).toBe("page");
      const island = renderIsland(PageFedChannel, page.props as PageFedProps);
      await advance(0);
      expect(door.calls, "the browser asked THIS competition's door").toEqual([`/api/v1/public/competitions/${COMP}/realtime-token`]);
      expect(rt.log).toContain(`setAuth ${TOKEN}`);
      expect(rt.log, "and joined the division the token covers").toContain(`channel division:${D1}`);
      const rendered = JSON.stringify(island.tree().map((el) => propsOf(el)), (_k, v) => (typeof v === "function" ? undefined : v));
      expect(rendered.length).toBeGreaterThan(0);
      expect(rendered).not.toContain("SENTINEL");
      expect(JWT_SHAPE.test(rendered)).toBe(false);
      island.unmount();
    } finally {
      if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prior;
    }
  });
});
