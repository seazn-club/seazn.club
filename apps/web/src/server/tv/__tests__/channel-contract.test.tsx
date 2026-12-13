// The seam of the slideshow (hall TV slideshow, Task 7): what `GET /api/tv/{code}/view` REALLY answers for a slideshow link is handed
// to the channel's own client code, and every turn of its playlist is drawn. The data is built through the real usecases (a seeded
// badminton and a seeded football division of one PRIVATE competition, results and live matches played through the real scoring
// door), read through the real route, validated by the real transport (`readTvView`) and drawn by the real scenes: no hand-built
// channel data anywhere, so a field the reader adds that a scene cannot draw is seen here and not on a hall's TV.
//
// Real Postgres (skipped without DATABASE_URL; CI runs it). `unstable_cache` is a passthrough: the cache is `channel-view.test.ts`'s.
// Sports: badminton and football (a set sport and a clocked sport, a league and a knockout).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", async (orig) => ({ ...(await orig<typeof import("next/cache")>()), unstable_cache: ((cb: unknown) => cb) as never }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), usePathname: () => "/tv/K7M2QX9P" }));
// The TV face is a build-time font: the class it hands back is a sentinel.
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "font-tv-class" }) }));
vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GET } from "@/app/api/tv/[code]/view/route";
import { ChannelScreen, TurnScene } from "@/components/tv/channel/channel-screen";
import { playlistOf, type Turn } from "@/components/tv/channel/playlist";
import type { ChannelData } from "@/components/tv/channel/types";
import type { LiveClock } from "@/components/tv/channel/use-live-clock";
import { tvLabelsFrom } from "@/components/tv/core/tv-labels";
import { readTvView } from "@/components/tv/core/tv-transport";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { sql } from "@/lib/db";
import { playBadminton, post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { channelWords } from "@/server/slideshow-labels";
import { createTvLink } from "../links";
import { HAS_DB, registerCourtViewRig } from "./_court-view-rig";
import { competition, division, org } from "./_channel-rig";

registerCourtViewRig();

const EN = JSON.parse(readFileSync(resolve(__dirname, "../../../dictionaries/en/public.json"), "utf8")) as Record<string, string>;
const CLOCK: LiveClock = { lead: 0, kickoffs: {}, now: () => Date.now() };

/** The real route, as a TV's browser calls it. */
async function poll(code: string): Promise<Response> {
  return GET(new Request(`http://localhost:3000/api/tv/${code}/view`, { headers: { "x-forwarded-for": "198.51.100.77" } }), { params: Promise.resolve({ code }) });
}

describe.skipIf(!HAS_DB)("the slideshow seam: the route's real JSON, the real transport, every turn of the playlist drawn", () => {
  it("draws every turn of a seeded badminton league and football knockout (one private competition): turns rendered printed and > 0", async () => {
    __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
    try {
      const { auth } = await org();
      const comp = await competition(auth, "private");
      const badminton = await division(auth, comp.id, "Open Singles", { sport: "badminton", stage: "league", names: ["Ana Ruiz", "Bo Chen", "Cy Dunn", "Di Eze"] });
      const football = await division(auth, comp.id, "Cup", { sport: "football", stage: "knockout", names: ["Reds", "Blues", "Greens", "Golds"] });
      await playBadminton(auth, badminton.lines[0]!.id, true); // a result
      await post(auth, badminton.lines[1]!.id, "core.start"); // a live badminton match
      await post(auth, football.lines[0]!.id, "core.start"); // a live football match
      await post(auth, football.lines[0]!.id, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      // An up next: a planned match a minute from now (today in the venue's zone, bar the last minute before its midnight).
      await sql`update fixtures set scheduled_at = now() + interval '1 minute' where id = ${badminton.lines[2]!.id}`;
      const link = await createTvLink(auth, { kind: "slideshow", competitionId: comp.id });

      // The route's own JSON.
      const res = await poll(link.code);
      expect(res.status).toBe(200);
      const wire = (await res.json()) as { ok: true; data: { view: ChannelData; scoring: unknown; serverTime: string } };
      expect(wire.data.scoring, "a slideshow has no scoring link").toBeNull();
      const data = wire.data.view;
      expect(data.state, "premise: the channel is on air").toBe("on_air");
      expect(data.divisions.map((d) => d.divisionName).sort(), "both sports' decks").toEqual(["Cup", "Open Singles"]);
      expect(new Set(data.live.map((l) => l.sportKey)), "both sports are in play").toEqual(new Set(["badminton", "football"]));

      // The transport accepts the very same JSON (its envelope checks), through a fetch that goes to the real route.
      vi.stubGlobal("fetch", async (url: string) => poll(/^\/api\/tv\/([^/]+)\/view/.exec(String(url))![1]!));
      try {
        const read = await readTvView(link.code, undefined, { lang: "en" });
        // The same answer, a second read later (each read stamps its own `generatedAt`).
        expect({ ...read.view, generatedAt: data.generatedAt }).toEqual(data);
        expect(read.scoring).toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }

      // Every turn of the playlist, drawn by the scene its kind maps to.
      const list = playlistOf(data);
      const turns: Turn[] = [...list.main, ...list.live];
      const kinds = new Set(turns.map((t) => t.kind));
      for (const need of ["table", "upnext", "bracket", "results", "live"] as const) expect(kinds.has(need), `premise: the seeded data has a ${need} turn`).toBe(true);
      const words = channelWords("en");
      const labels = tvLabelsFrom(EN);
      let rendered = 0;
      for (const turn of turns) {
        const markup = renderToStaticMarkup(
          <TurnScene turn={turn} data={data} words={words} tvLabels={labels} health="live" reducedMotion={false} liveClock={CLOCK} matchTime />,
        );
        expect(markup.length, `${turn.key}: it draws something`).toBeGreaterThan(0);
        expect(markup, `${turn.key}: no undefined or NaN reached the screen`).not.toMatch(/\bundefined\b|\bNaN\b|\[object Object\]/);
        expect(markup, `${turn.key}: no QR and no scoring path`).not.toMatch(/tv-qr|\/score\/|dl_[A-Za-z0-9]/);
        rendered++;
      }
      console.log(`slideshow seam: ${rendered} turns rendered (${[...kinds].sort().join(", ")})`);
      expect(rendered, "anti-vacuity: at least one turn per kind the data holds").toBeGreaterThanOrEqual(kinds.size);
      expect(rendered).toBe(turns.length);

      // And the whole screen, as the page mounts it, with the same JSON: the first paint is the channel and not the holding scene.
      const screen = renderToStaticMarkup(
        <ChannelScreen
          data={data}
          feed={{ kind: "tv", code: link.code, realtime: false, serverTime: wire.data.serverTime, lang: "en" }}
          words={words}
          tvLabels={labels}
          clockLocale={words.clockLocale}
          chrome={words.kiosk}
          backHref={null}
          matchTime
        />,
      );
      expect(screen).toContain('data-testid="tvc-screen"');
      expect(screen, "a started division is not the holding scene").not.toContain('data-testid="tvc-holding"');
      expect(screen).not.toContain(link.code);
    } finally {
      __setRateLimitCounterForTests(null);
    }
  });

  it("a slideshow link whose ticks leave one division draws only that division's turns (the sequence: tick, read again)", async () => {
    __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
    try {
      const { auth } = await org();
      const comp = await competition(auth, "private");
      const one = await division(auth, comp.id, "Alpha", { sport: "badminton", stage: "league", names: ["Ana Ruiz", "Bo Chen", "Cy Dunn", "Di Eze"] });
      const two = await division(auth, comp.id, "Bravo", { sport: "football", stage: "league", names: ["Reds", "Blues", "Greens", "Golds"] });
      const link = await createTvLink(auth, { kind: "slideshow", competitionId: comp.id });
      const { setSlideshowDivisions } = await import("../links");
      const names = async () => ((await (await poll(link.code)).json()) as { data: { view: ChannelData } }).data.view.divisions.map((d) => d.divisionName).sort();
      expect(await names()).toEqual(["Alpha", "Bravo"]);
      await setSlideshowDivisions(auth, link.id, [two.id]);
      expect(await names(), "only the ticked division is on the screen").toEqual(["Bravo"]);
      await setSlideshowDivisions(auth, link.id, null);
      expect(await names(), "all ticked again: both").toEqual(["Alpha", "Bravo"]);
      expect(one.id).not.toBe(two.id);
      const stored = await sql<{ division_ids: string[] | null }[]>`select division_ids from tv_links where id = ${link.id}`;
      expect(stored[0]!.division_ids, "null is stored for all ticked").toBeNull();
    } finally {
      __setRateLimitCounterForTests(null);
    }
  });
});
