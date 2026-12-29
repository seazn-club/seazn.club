// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): the page at `/watch/<code>` as it
// arrives, the REAL server component over real quick matches, a real phone, start and replay; the relay is the fake one.
//
// THE LEAK TEST is here. A person who gets this link must not reach the quick match by it, so everything the page sends is searched for the
// home token and everything else of the row: the HTML, and the props of every client component in it, which is what the browser is sent
// besides (the RSC payload). What the open page does afterwards is watch-view.test.tsx's; what its doors answer, watch-routes.test.ts's.
//
// ONE SPORT, on purpose: nothing here reads a sport; every quick match is badminton.
import type { ReactElement, ReactNode } from "react";
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ locale: "en" as "en" | "es" | "fr" | "nl" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => at.locale) }));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="the-player" /> }));

import { sql } from "@/lib/db";
import { siteOrigin, siteSupportEmail } from "@/lib/site-origin";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { QuickMatchWatch, type QuickMatchWatchProps } from "@/components/quick-match/watch-view";
import { HtmlLang } from "@/components/i18n/html-lang";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import { type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, seedReplay, takeGuestStreamTurn } from "@/server/usecases/__tests__/_guest-stream-rig";
import { showGuestStreamCode, startGuestStream, stopGuestStream } from "@/server/usecases/quick-match-stream";
import * as watching from "@/server/usecases/quick-match-watch";
import { hashHomeToken } from "@/server/usecases/quick-match-tokens";
import QuickMatchWatchRoute, { generateMetadata } from "../page";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

let relay: GuestRelay;
beforeEach(() => {
  at.locale = "en";
  relay = guestRelay({ connectAfterMs: 0 });
  setRelayDriversForTest(relay.deps.drivers);
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
  vi.restoreAllMocks();
});

const now = () => ({ ...relay.deps, now: () => new Date() });

function find(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) return node.reduce<ReactElement<Record<string, unknown>> | null>((hit, n) => hit ?? find(n, type), null);
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<Record<string, unknown>>;
  return el.type === type ? el : find(el.props.children, type);
}
/** The page: its HTML, what its island is handed (null: no island), and every prop of every element, as the browser is sent them. */
async function open(code: string): Promise<{ html: string; island: QuickMatchWatchProps | null; sent: string }> {
  const page = (await QuickMatchWatchRoute({ params: Promise.resolve({ code }) })) as ReactNode;
  return {
    html: renderToStaticMarkup(<>{page}</>),
    island: (find(page, QuickMatchWatch)?.props as unknown as QuickMatchWatchProps | undefined) ?? null,
    sent: JSON.stringify(page, (key, value: unknown) => (key === "_owner" || key === "_store" ? undefined : value)),
  };
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe.skipIf(!HAS_DB)("the page a watch link opens", () => {
  it("at every step it has the logo, the state and the two names, and nothing that leads to the quick match", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const m = await matchesOf(qm.competitionId);
    const m1 = m[0]!;
    const EMAIL = "creator@seazn.example";
    await sql`update quick_matches set email = ${EMAIL} where id = ${qm.id}`;
    const [row] = await sql<{ visitor_hash: string }[]>`select visitor_hash from quick_matches where id = ${qm.id}`;
    const [names] = await sql<{ home: string; away: string }[]>`
      select (select display_name from entrants where id = f.home_entrant_id) as home, (select display_name from entrants where id = f.away_entrant_id) as away
        from fixtures f where f.id = ${m1}`;
    const secrets: Record<string, string> = {
      "the home token": token.slice(3), "its hash": hashHomeToken(token), "the quick match's id": qm.id, "the competition's id": qm.competitionId,
      "the visitor's hash": row!.visitor_hash, "the creator's address": EMAIL, "the quick match's name": qm.name, "another match": m[1]!,
    };
    const seen: [step: string, page: Awaited<ReturnType<typeof open>>][] = [];
    const look = async (step: string) => void seen.push([step, await open(qm.watchCode)]);

    await look("waiting");
    const { text } = await showGuestStreamCode(qm, m1);
    secrets["the camera's code"] = text;
    await phoneScans(text, { at: new Date() });
    const { sessionId } = await startGuestStream(qm, m1, now);
    await look("starting");
    await watching.readWatchedStream(qm, now);
    await look("live");
    await stopGuestStream(qm, m1, sessionId, now);
    await look("preparing");
    await seedReplay(sessionId);
    await look("replay");

    let checked = 0;
    for (const [step, { html, island, sent }] of seen) {
      expect(island!.initial, step).toEqual({ step, match: step === "waiting" ? null : { fixtureId: m1, ...names }, earlier: false, replays: step === "replay" ? [{ fixtureId: m1, ...names }] : [] });
      expect(Object.keys(island!).sort()).toEqual(["base", "initial", "reportHref", "videoLabels"]);
      expect(island!.base).toBe(`/watch/${qm.watchCode}/stream`);
      expect(island!.reportHref).toBe(`mailto:${siteSupportEmail()}?subject=${encodeURIComponent(`Video report: ${siteOrigin()}/watch/${qm.watchCode}`)}`);
      expect(html).toContain('alt="Seazn Sports"');
      if (step === "waiting") expect(words(html)).not.toContain(names!.home);
      else expect(words(html)).toContain(`${names!.home} v ${names!.away}`);
      expect(sent, "PREMISE: the props are in what is searched").toContain(island!.base);
      for (const [what, value] of Object.entries(secrets)) {
        expect(value.length, `PREMISE: ${what} is a real value`).toBeGreaterThan(8);
        for (const where of [html, sent]) {
          expect(where, `${what}, ${step}`).not.toContain(value);
          checked++;
        }
      }
      // The page's own links: the logo's and the report mail's. No form and no button: there is nothing to press here.
      const hrefs = [...html.matchAll(/<a[^>]*href="([^"]*)"/g)].map((a) => a[1]!.split("?")[0]);
      expect(hrefs, step).toEqual(["live", "preparing", "replay"].includes(step) ? ["/", `mailto:${siteSupportEmail()}`] : ["/"]);
      expect(html).not.toMatch(/<form|<button/);
    }
    expect(seen.map(([step]) => step)).toEqual(["waiting", "starting", "live", "preparing", "replay"]);
    expect(checked).toBe(5 * Object.keys(secrets).length * 2);
  });

  it("drawing it writes nothing and asks the video provider nothing", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const m1 = (await matchesOf(qm.competitionId))[0]!;
    await phoneScans((await showGuestStreamCode(qm, m1)).text, { at: new Date() });
    await startGuestStream(qm, m1, now);
    const whole = async () => JSON.stringify([
      await sql`select q::text as r from quick_matches q where id = ${qm.id}`,
      await sql`select s::text as r from fixture_stream_sessions s where s.fixture_id = ${m1}`,
    ]);
    const before = await whole();
    expect(before, "PREMISE: the stream's row is there").toContain(m1);
    const asked = vi.spyOn(relay.ingest, "inputStatus");
    expect((await open(qm.watchCode)).island!.initial.step).toBe("starting");
    expect(asked).toHaveBeenCalledTimes(0);
    expect(await whole()).toBe(before);
  });

  it("a code never made, one that is no code, a home token and a match that has run out are one page, the same to the letter", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    expect((await open(qm.watchCode)).island, "PREMISE: it opened").not.toBeNull();
    await sql`update quick_matches set expires_at = now() - interval '1 hour' where id = ${qm.id}`;
    const pages: string[] = [];
    for (const dead of ["A".repeat(22), "nonsense", "\u0000", token, qm.id, qm.watchCode]) {
      const { html, island } = await open(dead);
      expect(island, dead).toBeNull();
      expect(html).not.toContain(dead);
      pages.push(html);
    }
    expect(pages).toHaveLength(6);
    expect(new Set(pages).size).toBe(1);
    expect(words(pages[0]!)).toBe("This video is not available Check that you have the whole link. The match and its video may have been deleted.");
  });

  it("a state that cannot be read does not break the page: it opens on the waiting screen, and the open page asks again", async () => {
    const { qm } = await makeQuickMatchWithToken();
    vi.spyOn(watching, "storedWatchedStream").mockRejectedValue(new Error("db"));
    const { html, island } = await open(qm.watchCode);
    expect(island!.initial).toEqual({ step: "waiting", match: null, earlier: false, replays: [] });
    expect(words(html)).toContain("The stream has not started yet");
  });

  it("is in the viewer's language, on the page and in the report mail (all four)", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const TITLES = { en: "The stream has not started yet", es: "", fr: "", nl: "" };
    const seen = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      at.locale = locale;
      const page = (await QuickMatchWatchRoute({ params: Promise.resolve({ code: qm.watchCode }) })) as ReactNode;
      const html = renderToStaticMarkup(<>{page}</>);
      expect(find(page, HtmlLang)!.props.lang).toBe(locale);
      const title = /<h1[^>]*>(.*?)<\/h1>/.exec(html)![1]!;
      if (TITLES[locale]) expect(title).toBe(TITLES[locale]);
      const subject = decodeURIComponent((find(page, QuickMatchWatch)!.props.reportHref as string).split("subject=")[1]!);
      expect(subject).toMatch(new RegExp(` ${siteOrigin()}/watch/${qm.watchCode}$`));
      seen.add(`${title}|${subject}`);
    }
    expect(seen.size).toBe(4);
  });
});

describe("what a chat app and a search engine are told", () => {
  it("one title and one picture for every link, naming no player; never indexed", async () => {
    const meta = await generateMetadata();
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.title).toEqual({ absolute: "Watch this match on Seazn Sports" });
    expect(meta.openGraph).toMatchObject({ title: "Watch this match on Seazn Sports", description: "The live video, then the replay.", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] });
    expect(generateMetadata, "it is made without being told the code, so it cannot differ by link").toHaveLength(0);
    at.locale = "fr";
    expect((await generateMetadata()).title).not.toEqual(meta.title);
  });
});
