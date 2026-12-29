// Quick match streaming, Task 3: what the quick match page hands its camera card, and that streaming can never take the page down.
//
// The page under test is the REAL async server component over REAL quick matches (`createQuickMatch`), as page.test.tsx has it. Two reads
// are stood in for, because both are proven where they live: the stream's stored state (`storedGuestStream`, quick-match-stream.test.ts;
// the page over the real one is stream-slot-provider.test.tsx) and a free club's credits. The card's behaviour is stream-card.test.tsx.
//
// THE HOME TOKEN reaches the card in one prop, the address of its doors; nowhere else, and never the two links a guest hands on: the video
// link and the report mail that carries it.
//
// Sport: badminton, as page.test.tsx (nothing here reads the sport but the /start link).
import { randomBytes as kekBytes, randomUUID } from "node:crypto";
import type { ReactElement, ReactNode } from "react";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { siteOrigin, siteSupportEmail } from "@/lib/site-origin";
import type { CreateQuickMatch } from "@/server/api-v1/schemas";
import { createQuickMatchAnyFormat } from "@/server/usecases/__tests__/_quick-match-knockout";
import { readQuickMatchHome, resolveQuickMatchToken, type QuickMatchHome } from "@/server/usecases/quick-match-home";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";
import { QuickMatchHomeView } from "@/components/quick-match/home";
import { QuickMatchStreamCard, type QuickMatchStreamCardProps } from "@/components/quick-match/stream-card";
import QuickMatchHomePage from "../page";

vi.stubEnv("DEVICE_LINK_KEK", kekBytes(32).toString("hex"));
const at = vi.hoisted(() => ({
  locale: "en" as "en" | "fr",
  read: vi.fn(),
  credits: vi.fn(),
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => at.locale) }));
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
vi.mock("@/server/usecases/quick-match-stream", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/quick-match-stream")>()), storedGuestStream: at.read,
}));
vi.mock("@/server/usecases/stream-credits", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/stream-credits")>()), streamMonthlyRateByPlan: at.credits,
}));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="the-player" /> }));

const HAS_DB = !!process.env.DATABASE_URL;
const EMAIL = "creator@seazn.example";
const stream = (over: Partial<GuestStream> = {}): GuestStream => ({
  available: true, left: 3, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: null, replays: [], replayComingFixtureId: null, ...over,
});

let variant: string;
beforeAll(async () => {
  if (!HAS_DB) return;
  const [row] = await sql<{ key: string }[]>`
    select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
  if (!row) throw new Error("no system badminton variant: run `npm run sync:sports` against this database");
  variant = row.key;
});
beforeEach(() => {
  at.locale = "en";
  at.read.mockReset().mockResolvedValue(stream());
  at.credits.mockReset().mockResolvedValue(new Map([["community", 5]]));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function make(over: Partial<CreateQuickMatch> = {}): Promise<{ token: string; home: QuickMatchHome }> {
  const out = await createQuickMatchAnyFormat(
    { name: `QM stream ${randomUUID().slice(0, 8)}`, sport_key: "badminton", variant_key: variant, kind: "pair", format: "league",
      sides: ["Ravi", "Sam", "Mia"], plays: 1, email: null, locale: "en", ...over },
    { visitorHash: hashVisitorKey(mintVisitorKey()), baseUrl: "https://seazn.example" },
  );
  await sql`update quick_matches set email = ${EMAIL} where id = ${out.id}`;
  return { token: out.token, home: (await readQuickMatchHome((await resolveQuickMatchToken(out.token))!))! };
}

function find(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) return node.reduce<ReactElement<Record<string, unknown>> | null>((hit, n) => hit ?? find(n, type), null);
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.type === type) return el;
  return find(el.props.children, type);
}
/** The page, its camera card's props (null: no card), and its HTML. */
async function open(token: string): Promise<{ card: QuickMatchStreamCardProps | null; html: string }> {
  const page = (await QuickMatchHomePage({ params: Promise.resolve({ token }) })) as ReactNode;
  const slots = find(page, QuickMatchHomeView)!.props.slots as { stream?: ReactNode };
  return {
    card: (find(slots.stream, QuickMatchStreamCard)?.props as unknown as QuickMatchStreamCardProps | undefined) ?? null,
    html: renderToStaticMarkup(<>{page}</>),
  };
}

describe.skipIf(!HAS_DB)("the camera card on the quick match page", () => {
  it("hands over the first read, the match up next and its words, one hour, the credits and a free club's start", async () => {
    const { token, home } = await make();
    const { card, html } = await open(token);
    expect(at.read.mock.calls.map(([row, fixture]) => [(row as { id: string }).id, fixture])).toEqual([[home.row.id, home.next!.id]]);
    expect(card).toMatchObject({
      base: `/q/${token}/stream`,
      quickMatchId: home.row.id,
      initial: stream(),
      upNext: home.next!.id,
      duration: "1 hour",
      credits: 5,
    });
    const [a, b] = [home.next!.home!.name, home.next!.away!.name];
    expect(card!.matches[home.next!.id]).toEqual({ label: "Match 1", home: a, away: b, sides: `${a} v ${b}` });
    expect(Object.keys(card!.matches).sort(), "every match, for a page left open").toEqual(home.fixtures.map((f) => f.id).sort());
    expect(at.credits.mock.calls).toEqual([[["community"]]]);
    const start = new URL(card!.createHref, "https://seazn.example");
    expect([start.pathname, start.searchParams.get("sport"), start.searchParams.get("utm_medium")]).toEqual(["/en/start", "badminton", "home-stream"]);
    expect(html).toContain('data-testid="qm-stream"');
    expect(html).toContain("Stream it live");
  });

  it("Share video and the report mail carry the match's one video link, never its token; nothing else of the read crosses to the browser", async () => {
    const { token, home } = await make();
    at.read.mockResolvedValue(stream({ left: 2, videoFixtureId: home.next!.id }));
    const { card, html } = await open(token);
    const [{ watch_code }] = await sql<[{ watch_code: string }]>`select watch_code from quick_matches where id = ${home.row.id}`;
    expect(watch_code, "PREMISE: a real code").toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(card!.watchPath).toBe(`/watch/${watch_code}`);
    expect(card!.reportHref).toBe(`mailto:${siteSupportEmail()}?subject=${encodeURIComponent(`Video report: ${siteOrigin()}/watch/${watch_code}`)}`);
    expect((await open(token)).card!.watchPath, "the next page shows the same link").toBe(card!.watchPath);
    const { base, ...rest } = card!;
    expect(base).toContain(token);
    expect(JSON.stringify(rest)).not.toContain(token);
    expect(JSON.stringify(card)).not.toContain(EMAIL);
    const drawn = /<section[^>]*data-testid="qm-stream"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
    expect(drawn, "PREMISE: the card is drawn").toContain("Report this video");
    expect(drawn, "the card's own markup").not.toContain(token);
  });

  it("streaming that cannot be read never takes the page down: no card, the match still to score", async () => {
    const { token } = await make();
    at.read.mockRejectedValue(new Error("no database"));
    const { card, html } = await open(token);
    expect(card).toBeNull();
    expect(html).not.toContain("qm-stream");
    expect(html).toContain('data-testid="qm-hero"');
  });

  it("credits that cannot be read, or that a free club does not get, are no number, and the card stays", async () => {
    const { token } = await make();
    for (const set of [() => at.credits.mockRejectedValue(new Error("no plans")), () => at.credits.mockResolvedValue(new Map())]) {
      set();
      expect((await open(token)).card).toMatchObject({ credits: null });
    }
  });

  it("nothing to offer and nothing to watch: no card at all", async () => {
    const { token } = await make();
    at.read.mockResolvedValue(stream({ available: false }));
    const { card, html } = await open(token);
    expect(card).toBeNull();
    expect(html).not.toContain("qm-stream");
  });

  it("every match played: nothing is asked about a match, and the replay is named by ITS match", async () => {
    const { token, home } = await make();
    await sql`update fixtures set status = 'decided', outcome = ${sql.json({ kind: "win", winner: home.fixtures[0]!.home!.entrantId })}
              where division_id = ${home.divisionId}`;
    const over = (await readQuickMatchHome((await resolveQuickMatchToken(token))!))!;
    expect(over.next, "PREMISE: no match is up next").toBeNull();
    const last = over.fixtures[2]!;
    at.read.mockResolvedValue(stream({ left: 1, videoFixtureId: last.id }));
    const { card, html } = await open(token);
    expect(at.read.mock.calls.map(([, fixture]) => fixture)).toEqual([null]);
    expect(card!.upNext).toBeNull();
    expect(card!.matches[last.id]!.label).toBe("Match 3");
    expect(html).toContain("Match 3 replay");
    expect(html).not.toContain("qm-stream-open");
  });

  it("opened while a replay is on its way, also after the last match: the card says so, for THAT match", async () => {
    const { token, home } = await make();
    const last = home.fixtures[2]!;
    at.read.mockResolvedValue(stream({ left: 2, replayComingFixtureId: last.id }));
    const between = await open(token);
    expect(between.html).toMatch(/data-testid="qm-stream"[^>]*data-step="preparing"/);
    expect(between.card!.matches[last.id]?.label).toBe("Match 3");
    await sql`update fixtures set status = 'decided', outcome = ${sql.json({ kind: "win", winner: home.fixtures[0]!.home!.entrantId })}
              where division_id = ${home.divisionId}`;
    const after = await open(token);
    expect(after.card, "every match is played").toMatchObject({ upNext: null });
    expect(after.html).toContain("Your replay is on its way");
  });

  it("a stream on one match while another is up next: both are named; a knockout's by its round", async () => {
    const { token, home } = await make({ format: "knockout", sides: ["Ravi", "Sam", "Mia", "Noor"] });
    const [one, two] = home.fixtures.filter((f) => f.home !== null && f.away !== null);
    at.read.mockResolvedValue(stream({ left: 2, active: { fixtureId: two!.id, sessionId: "s", state: "live", endsAt: "2026-12-27T11:00:00.000Z" }, videoFixtureId: two!.id }));
    const { card } = await open(token);
    expect(card!.upNext).toBe(one!.id);
    expect(Object.fromEntries(Object.entries(card!.matches).map(([id, w]) => [id, w.label]))).toEqual({ [one!.id]: "Semi-final 1", [two!.id]: "Semi-final 2" });
  });

  it("a match the page no longer has is left unnamed, never guessed", async () => {
    const { token } = await make();
    const gone = randomUUID();
    at.read.mockResolvedValue(stream({ left: 2, videoFixtureId: gone }));
    const { card, html } = await open(token);
    expect(card!.matches[gone]).toBeUndefined();
    expect(html).toMatch(/data-testid="qm-stream-title"[^>]*>Replay</);
  });

  it("in the viewer's language, the time and the start of a club included", async () => {
    at.locale = "fr";
    const { token } = await make();
    const { card, html } = await open(token);
    // French joins a number and its unit with a no-break space.
    expect(card!.duration.replace(/\s/g, " ")).toBe("1 heure");
    expect(card!.createHref).toMatch(/^\/fr\/start\?/);
    expect(html).toContain("Diffusez-le en direct");
    expect(html).not.toMatch(/quickMatch\.stream\./);
  });
});

describe.skipIf(!HAS_DB)("where the card is", () => {
  it("on a phone: under the match, above it while live, always before the actions; on a computer it opens the right-hand column", async () => {
    const { token, home } = await make();
    const orders = async () => {
      const { html } = await open(token);
      const node = (id: string) => {
        const i = html.indexOf(`data-testid="${id}"`);
        expect(i, id).toBeGreaterThan(-1);
        return i;
      };
      /** The `order-N` of the nearest element opened before `id` that has one, itself included. */
      const orderOf = (id: string) => {
        const upTo = html.slice(0, html.indexOf(">", node(id)));
        return Number([...upTo.matchAll(/\border-(\d)\b/g)].at(-1)?.[1]);
      };
      return { title: orderOf("qm-played"), card: orderOf("qm-stream"), hero: orderOf("qm-hero"), actions: orderOf("qm-actions"), rest: orderOf("qm-anyone"),
        cardAfterActions: node("qm-stream") > node("qm-actions"), cardBeforeList: node("qm-stream") < node("qm-match") };
    };
    const idle = await orders();
    expect(idle.title).toBeLessThan(idle.hero);
    expect(idle.hero).toBeLessThan(idle.card);
    expect(idle.card).toBeLessThan(idle.actions);
    expect(idle.actions).toBeLessThan(idle.rest);
    expect([idle.cardAfterActions, idle.cardBeforeList], "the first thing in the right-hand column").toEqual([true, true]);
    at.read.mockResolvedValue(stream({ left: 2, active: { fixtureId: home.next!.id, sessionId: "s", state: "live", endsAt: "2026-12-27T11:00:00.000Z" }, videoFixtureId: home.next!.id }));
    const live = await orders();
    expect(live.title).toBeLessThan(live.card);
    expect(live.card).toBeLessThan(live.hero);
  });
});
