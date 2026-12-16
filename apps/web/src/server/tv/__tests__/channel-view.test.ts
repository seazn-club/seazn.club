// The hall TV channel's one read (`server/tv/channel/view.ts`) for its three kinds of address: signed in, public Present and a
// slideshow link. Expected values come from the seeded rows, the dictionaries, the venue clock and the public rules, never from
// the code under test, and every write that matters goes through the real usecase.
//
// Real Postgres (skipped without DATABASE_URL; CI runs it) and Next's REAL `unstable_cache` over a memory-only
// `IncrementalCache`, each read inside the request storages a route runs it in. The write side's `revalidateTag` is forwarded to
// that cache, which is what Next's own flush does at the end of a request.
//
// Sports: badminton, football and chess.
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Next's node environment installs this before any server module loads; without it Next's storages throw on `run`.
  const g = globalThis as { AsyncLocalStorage?: unknown };
  g.AsyncLocalStorage ??= process.getBuiltinModule("node:async_hooks").AsyncLocalStorage;
});

const probe = vi.hoisted(() => ({
  /** Every `unstable_cache` the process asked for. */
  cached: [] as { keyParts: string[]; tags: string[] | undefined; revalidate: unknown }[],
  /** The division of every organiser deck BUILT (a cache hit builds none). */
  built: [] as string[],
  /** Organiser builds running now, the most at once, and how many have ended. */
  running: 0,
  peak: 0,
  finished: 0,
  /** Run inside a build, before it reads and after it has read. A throw is the build's own. */
  before: null as null | ((divisionId: string) => Promise<void>),
  after: null as null | ((divisionId: string) => Promise<void>),
  /** Run where a read resolves its sponsors: before it asks for any deck. */
  preamble: null as null | (() => Promise<void>),
  expire: null as null | ((tag: string, profile: unknown) => void),
}));
vi.mock("next/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/cache")>();
  return {
    ...actual,
    unstable_cache: ((cb, keyParts, options) => {
      probe.cached.push({ keyParts: keyParts ?? [], tags: options?.tags, revalidate: options?.revalidate });
      return actual.unstable_cache(cb, keyParts, options);
    }) as typeof actual.unstable_cache,
    revalidateTag: (tag: string, profile: unknown) => probe.expire?.(tag, profile),
    revalidatePath: vi.fn(),
    updateTag: vi.fn(),
  };
});
vi.mock("../channel/deck", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../channel/deck")>();
  return {
    ...actual,
    organiserDeck: (async (scope, division, opts) => {
      probe.built.push(division.id);
      probe.peak = Math.max(probe.peak, ++probe.running);
      try {
        await probe.before?.(division.id);
        const deck = await actual.organiserDeck(scope, division, opts);
        await probe.after?.(division.id);
        return deck;
      } finally {
        probe.running--;
        probe.finished++;
      }
    }) as typeof actual.organiserDeck,
    publicDeck: (async (data, opts) => {
      await probe.before?.(data.division.id);
      return actual.publicDeck(data, opts);
    }) as typeof actual.publicDeck,
  };
});
vi.mock("@/server/usecases/sponsors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/usecases/sponsors")>();
  return {
    ...actual,
    resolveSponsors: (async (...args) => {
      await probe.preamble?.();
      return actual.resolveSponsors(...args);
    }) as typeof actual.resolveSponsors,
  };
});
vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { builtinModules } from "@seazn/engine/sports";
import { workAsyncStorage, type WorkStore } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage, type WorkUnitStore } from "next/dist/server/app-render/work-unit-async-storage.external";
import { defaultConfig } from "next/dist/server/config-shared";
import { IncrementalCache } from "next/dist/server/lib/incremental-cache";
import FileSystemCache from "next/dist/server/lib/incremental-cache/file-system-cache";
import { nodeFs } from "next/dist/server/lib/node-fs-methods";
import { revalidateTag } from "next/cache";
import { sql, statementCount } from "@/lib/db";
import type { Locale } from "@/lib/i18n-constants";
import { log } from "@/server/logger";
import { msgFor } from "@/lib/messages-i18n";
import type { AuthCtx } from "@/server/api-v1/auth";
import { declaredVariant } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { divisionTag } from "@/server/public-site/cache-tags";
import type { FixtureSlideItem } from "@/server/slideshow-data";
import { createCompetition } from "@/server/usecases/competitions";
import { archiveDivision, createDivision, deleteDivision, patchDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { patchPerson } from "@/server/usecases/persons";
import { putScheduleSettings, startDivision } from "@/server/usecases/schedule";
import { createSponsor } from "@/server/usecases/sponsors";
import { completeStage, createStages, generateStageFixtures } from "@/server/usecases/stages";
import { createCourt, createVenue } from "@/server/usecases/venues";
import { liftPlanCap, seedOrg } from "@/server/usecases/__tests__/_seed";
import { playlistOf } from "@/components/tv/channel/playlist";
import type { DivisionDeck } from "../channel/deck";
import { publicChannel, signedInChannel, tvChannel, type ChannelData } from "../channel/view";
import { liveCourtMatches } from "../court-view";
import { createTvLink, regenerateTvLink, revokeTvLink, setSlideshowDivisions, type TvLink } from "../links";
import { HAS_DB, registerCourtViewRig } from "./_court-view-rig";

registerCourtViewRig();

// ── Next's cache, as a route handler holds it ────────────────────────────────────────────────────────────────────────────

const cache = new IncrementalCache({
  fs: nodeFs,
  dev: false,
  flushToDisk: false,
  minimalMode: false,
  serverDistDir: path.join(os.tmpdir(), `tv-channel-view-${randomUUID()}`, "server"),
  requestHeaders: {},
  maxMemoryCacheSize: 50 * 1024 * 1024,
  previewProps: { previewModeId: "t", previewModeSigningKey: "t", previewModeEncryptionKey: "t" },
  prerenderManifest: {
    version: 4,
    routes: {},
    dynamicRoutes: {},
    notFoundRoutes: [],
    preview: { previewModeId: "t", previewModeSigningKey: "t", previewModeEncryptionKey: "t" },
  } as unknown as ConstructorParameters<typeof IncrementalCache>[0]["prerenderManifest"],
  fetchCacheKeyPrefix: "",
  CurCacheHandler: FileSystemCache,
  allowedRevalidateHeaderKeys: [],
});
probe.expire = (tag, profile) => {
  void cache.revalidateTag([tag], typeof profile === "object" && profile !== null ? (profile as { expire?: number }) : { expire: 31_536_000 });
};

/** One request: the read inside both storages, then every pending cache write awaited. */
async function request<T>(read: () => Promise<T>): Promise<T> {
  const workStore = {
    route: "/api/tv/[code]/view",
    page: "/api/tv/[code]/view/route",
    incrementalCache: cache,
    isStaticGeneration: false,
    isOnDemandRevalidate: false,
    isDraftMode: false,
    nextFetchId: 1,
    cacheLifeProfiles: defaultConfig.cacheLife,
  } as unknown as WorkStore & { pendingRevalidates?: Record<string, Promise<unknown>> };
  const unit = { type: "request", phase: "render", url: { pathname: "/tv/probe", search: "" } } as unknown as WorkUnitStore;
  return workAsyncStorage.run(workStore, () =>
    workUnitAsyncStorage.run(unit, async () => {
      const out = await read();
      await Promise.all(Object.values(workStore.pendingRevalidates ?? {}));
      return out;
    }),
  );
}

const tv = (link: TvLink, opts: { locale?: Locale; now?: Date } = {}): Promise<ChannelData> =>
  request(() => tvChannel(link, { locale: opts.locale ?? "en" }, opts.now));
const signedIn = (auth: AuthCtx, competitionId: string, divisionId?: string, now?: Date): Promise<ChannelData> =>
  request(() => signedInChannel(auth, { competitionId, ...(divisionId === undefined ? {} : { divisionId }) }, now));
const present = (orgSlug: string, competitionSlug: string, divisionSlug?: string, now?: Date): Promise<ChannelData | null> =>
  request(() => publicChannel({ orgSlug, competitionSlug, ...(divisionSlug === undefined ? {} : { divisionSlug }) }, now));

// ── seeds ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Sport = "badminton" | "football" | "boardgame";
const VARIANT: Record<Sport, string> = { badminton: "bwf", football: "11-a-side", boardgame: "rapid" };

interface Org {
  auth: AuthCtx;
  orgSlug: string;
}
async function org(o: { plan?: "community" | "pro"; tz?: string } = {}): Promise<Org> {
  const { auth } = await seedOrg(o.plan ?? "pro");
  await sql`update organizations set timezone = ${o.tz ?? "Europe/Amsterdam"} where id = ${auth.orgId}`;
  const [row] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  return { auth, orgSlug: row!.slug };
}

const competition = (auth: AuthCtx, visibility: "public" | "private" = "private") =>
  createCompetition(auth, { ends_on: "2030-12-31", name: `Channel ${randomUUID().slice(0, 6)}`, visibility, branding: {} });

const slideshowLink = async (auth: AuthCtx, competitionId: string, ticks?: string[]): Promise<TvLink> => {
  const link = await createTvLink(auth, { kind: "slideshow", competitionId });
  if (ticks !== undefined) await setSlideshowDivisions(auth, link.id, ticks);
  return link;
};

interface Line {
  id: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
}
interface Div {
  id: string;
  name: string;
  slug: string;
  stageId: string;
  lines: Line[];
}

const member = (full_name: string) => ({
  new_person: { full_name, dob: null, gender: null },
  squad_number: null,
  default_position_key: null,
  is_captain: false,
  roles: [] as string[],
});

/** A division built through the real usecases: `names` entrants (an individual is her own one member) and one drawn stage.
 *  `status` active is a real Start; scheduled is published and not started; setup is neither. */
async function division(
  auth: AuthCtx,
  competitionId: string,
  name: string,
  o: { sport?: Sport; names?: string[]; stage?: "league" | "knockout"; status?: "setup" | "scheduled" | "active"; youth?: boolean } = {},
): Promise<Div> {
  const sport = o.sport ?? "badminton";
  const module_ = builtinModules.find((m) => m.key === sport)!;
  const variant = declaredVariant(sport, VARIANT[sport]);
  const created = await createDivision(auth, competitionId, {
    name,
    sport_key: sport,
    variant_key: variant,
    config: (module_.variants as Record<string, unknown>)[variant] as Record<string, unknown>,
  });
  if (o.youth) await sql`update divisions set youth = true where id = ${created.id}`;
  const kind = module_.entrantModel?.defaultKind ?? "individual";
  const names = o.names ?? ["One", "Two", "Three", "Four"].map((n) => `${name} ${n}`);
  await createEntrants(
    auth,
    created.id,
    names.map((n, i) => ({ kind, display_name: n, seed: i + 1, members: kind === "individual" ? [member(n)] : [] })) as never,
  );
  const stageKind = o.stage ?? "league";
  const [stage] = await createStages(auth, created.id, { seq: 1, kind: stageKind, name: stageKind === "league" ? "League" : "Cup", config: {} } as never);
  await generateStageFixtures(auth, stage!.id);
  const status = o.status ?? "active";
  if (status === "active") await startDivision(auth, created.id);
  if (status === "scheduled") await sql`update divisions set status = 'scheduled' where id = ${created.id}`;
  const [row] = await sql<{ slug: string }[]>`select slug from divisions where id = ${created.id}`;
  return { id: created.id, name, slug: row!.slug, stageId: stage!.id, lines: await linesOf(created.id) };
}

const linesOf = (divisionId: string): Promise<Line[]> =>
  sql<Line[]>`
    select f.id, h.display_name as home, a.display_name as away, h.id as "homeId", a.id as "awayId"
      from fixtures f
      join entrants h on h.id = f.home_entrant_id
      join entrants a on a.id = f.away_entrant_id
     where f.division_id = ${divisionId}
     order by f.round_no, f.seq_in_round, f.id`;

const place = (fixtureId: string, at: string | null, court: { id: string; venue_id: string } | null = null) =>
  sql`update fixtures set scheduled_at = ${at}, court_id = ${court?.id ?? null}, venue_id = ${court?.venue_id ?? null} where id = ${fixtureId}`;

const setStatus = (fixtureId: string, status: string) => sql`update fixtures set status = ${status} where id = ${fixtureId}`;

/** The venue zone of a division: its organisation's (a division has no zone of its own). */
async function venueZone(auth: AuthCtx, divisionId: string, tz: string): Promise<void> {
  await putScheduleSettings(auth, divisionId, {
    config: { startAt: "2026-11-01T00:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts: [], perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
  });
  await sql`update organizations set timezone = ${tz} where id = ${auth.orgId}`;
}

const kickoffAt = async (fixtureId: string): Promise<Date> =>
  (await sql<{ recorded_at: Date }[]>`select recorded_at from score_events where fixture_id = ${fixtureId} and type = 'core.start'`)[0]!.recorded_at;

// ── readers of an answer ─────────────────────────────────────────────────────────────────────────────────────────────────

const ids = (ch: { divisions: DivisionDeck[] }) => ch.divisions.map((d) => d.divisionId);
const deckOf = (ch: ChannelData, d: Div): DivisionDeck => {
  const found = ch.divisions.find((x) => x.divisionId === d.id);
  if (!found) throw new Error(`no deck for ${d.name}`);
  return found;
};
const itemsOf = (deck: DivisionDeck, scene: "results" | "upnext"): FixtureSlideItem[] =>
  deck.slides.flatMap((s) => (s.kind === "fixtures" && s.scene === scene ? s.items : []));
const matchups = (items: readonly { home: string; away: string }[]) => items.map((i) => `${i.home} v ${i.away}`);
const liveIds = (ch: ChannelData) => ch.live.map((l) => l.match.fixtureId);

/** Every string in an answer, keys included. */
function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsOf(v, out);
  else if (value !== null && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      out.push(key);
      stringsOf(v, out);
    }
  }
  return out;
}
const mentions = (ch: unknown, needle: string): string[] => stringsOf(ch).filter((s) => s.includes(needle));

/** What an answer that opens nothing holds, whatever asked. */
function expectNothing(ch: ChannelData, label: string): void {
  expect(
    {
      state: ch.state, competitionId: ch.competitionId, competitionName: ch.competitionName, crestUrl: ch.crestUrl,
      themeStyle: ch.themeStyle, sponsors: ch.sponsors, divisions: ch.divisions, live: ch.live, nextRefreshAt: ch.nextRefreshAt,
    },
    label,
  ).toEqual({
    state: "unavailable", competitionId: "", competitionName: "", crestUrl: null,
    themeStyle: null, sponsors: [], divisions: [], live: [], nextRefreshAt: null,
  });
}

const NOW = new Date("2026-11-07T10:00:00.000Z");
/** The midnight that ends 2026-11-07 in Amsterdam (UTC+1 in November). */
const AMSTERDAM_MIDNIGHT = "2026-11-07T23:00:00.000Z";

// ── the empty cases ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the TV channel: the empty cases first", () => {
  it("a competition with no divisions is on air with none, at all three addresses", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const answers = [
      await signedIn(auth, comp.id, undefined, NOW),
      await tv(await slideshowLink(auth, comp.id), { now: NOW }),
      (await present(orgSlug, comp.slug, undefined, NOW))!,
    ];
    for (const ch of answers) {
      expect(ch).toMatchObject({
        state: "on_air", competitionId: comp.id, competitionName: comp.name, divisions: [], live: [], nextRefreshAt: null,
        generatedAt: NOW.toISOString(),
      });
    }
    expect(answers).toHaveLength(3);
  }, 120_000);

  it("nothing ticked has started: divisions are present, none started, live empty", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const running = await division(auth, comp.id, "Alpha");
    await post(auth, running.lines[0]!.id, "core.start");
    const bravo = await division(auth, comp.id, "Bravo", { status: "scheduled" });
    const cobalt = await division(auth, comp.id, "Cobalt", { sport: "football", status: "scheduled" });
    const link = await slideshowLink(auth, comp.id, [bravo.id, cobalt.id]);

    const ch = await tv(link, { now: NOW });
    expect(ch.state).toBe("on_air");
    expect(ids(ch)).toEqual([bravo.id, cobalt.id]);
    expect(ch.divisions.map((d) => d.started)).toEqual([false, false]);
    expect(ch.live).toEqual([]);
    expect(ch.nextRefreshAt).toBe(AMSTERDAM_MIDNIGHT);
    // The pair: the same competition with every division ticked holds the started one and its match.
    await setSlideshowDivisions(auth, link.id, null);
    const all = await tv(link, { now: NOW });
    expect(all.divisions.map((d) => d.started)).toEqual([true, false, false]);
    expect(liveIds(all)).toEqual([running.lines[0]!.id]);
  }, 120_000);

  it("every ticked division deleted or archived gives an on-air channel with no divisions", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const archived = await division(auth, comp.id, "Alpha", { status: "scheduled" });
    const deleted = await division(auth, comp.id, "Bravo", { status: "scheduled" });
    const other = await division(auth, comp.id, "Cobalt");
    await post(auth, other.lines[0]!.id, "core.start");
    const link = await slideshowLink(auth, comp.id, [archived.id, deleted.id]);
    expect(ids(await tv(link, { now: NOW })), "premise: both show before").toEqual([archived.id, deleted.id]);

    await archiveDivision(auth, archived.id);
    // A published division is deleted by the purge: archived, then removed after the 30 days.
    await archiveDivision(auth, deleted.id);
    await sql`update divisions set archived_at = now() - interval '31 days' where id = ${deleted.id}`;
    await deleteDivision(auth, deleted.id);
    expect(await sql`select 1 from divisions where id = ${deleted.id}`, "premise: it is gone").toHaveLength(0);
    const [stored] = await sql<{ division_ids: string[] }[]>`select division_ids from tv_links where id = ${link.id}`;
    expect(stored!.division_ids, "premise: the stored choice still names both").toEqual([archived.id, deleted.id]);

    const ch = await tv(link, { now: NOW });
    expect(ch).toMatchObject({ state: "on_air", competitionName: comp.name, divisions: [], live: [], nextRefreshAt: null });
    expect(mentions(ch, "Cobalt"), "an unticked division never stands in").toEqual([]);
  }, 120_000);
});

// ── what a TV link may show ──────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the TV link: what it may show", () => {
  it("the TV link shows ticked divisions only, never one in setup or archived; unticking removes its scenes and its live match on the next read", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    await post(auth, alpha.lines[0]!.id, "core.start");
    const bravo = await division(auth, comp.id, "Bravo", { sport: "football" });
    const setup = await division(auth, comp.id, "Cobalt", { status: "setup" });
    await setStatus(setup.lines[0]!.id, "in_play"); // nothing writes this; the gate must hold even so
    const gone = await division(auth, comp.id, "Delta", { status: "scheduled" });
    await setStatus(gone.lines[0]!.id, "in_play");
    await archiveDivision(auth, gone.id);
    const link = await slideshowLink(auth, comp.id);

    let checked = 0;
    const holds = async (label: string, shown: Div[], live: string[]) => {
      const ch = await tv(link, { now: NOW });
      expect(ids(ch), label).toEqual(shown.map((d) => d.id));
      expect(liveIds(ch), label).toEqual(live);
      for (const d of [alpha, bravo, setup, gone]) {
        const found = mentions(ch, d.name).length;
        if (shown.includes(d)) expect(found, `${label}: ${d.name} is on the screen`).toBeGreaterThan(0);
        else expect(found, `${label}: nothing of ${d.name} leaves`).toBe(0);
        checked++;
      }
    };
    await holds("every division", [alpha, bravo], [alpha.lines[0]!.id]);
    await setSlideshowDivisions(auth, link.id, [alpha.id, setup.id]);
    await holds("a division in setup ticked", [alpha], [alpha.lines[0]!.id]);
    await setSlideshowDivisions(auth, link.id, [bravo.id]);
    await holds("the live division unticked", [bravo], []);
    await setSlideshowDivisions(auth, link.id, [alpha.id]);
    await holds("ticked again", [alpha], [alpha.lines[0]!.id]);
    expect(checked).toBe(16);
  }, 120_000);

  it("a revoked, replaced or non-slideshow link opens nothing, and so does an archived competition", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    await post(auth, alpha.lines[0]!.id, "core.start");
    await createSponsor(auth, { name: "Acme", tier: "partner", status: "active", competition_id: comp.id } as never);
    const first = await slideshowLink(auth, comp.id);
    expect(liveIds(await tv(first)), "premise: the link shows the match").toEqual([alpha.lines[0]!.id]);

    const second = await regenerateTvLink(auth, first.id);
    expectNothing(await tv(first, { locale: "es" }), "the replaced code");
    expect((await tv(first, { locale: "es" })).locale).toBe("es");
    expect((await tv(second)).state, "the new code").toBe("on_air");

    // `slideshowDivisionIds` answers a revoked row too: only the code says it is gone.
    await revokeTvLink(auth, second.id);
    expectNothing(await tv(second), "revoked");

    // The link is re-checked on every read: a row whose competition is another organisation's opens nothing.
    const crossed = await slideshowLink(auth, (await competition(auth)).id);
    expect((await tv(crossed)).state, "premise: it opens").toBe("on_air");
    const stranger = await competition((await org()).auth);
    await sql`update tv_links set competition_id = ${stranger.id} where id = ${crossed.id}`;
    expectNothing(await tv(crossed), "another organisation's competition");

    const wall = await createTvLink(auth, { kind: "wall", competitionId: comp.id });
    expectNothing(await tv(wall), "a wall's code");

    const third = await slideshowLink(auth, comp.id);
    expect((await tv(third)).state, "premise: a fresh link").toBe("on_air");
    await sql`update competitions set status = 'archived' where id = ${comp.id}`;
    expectNothing(await tv(third), "an archived competition");
  }, 120_000);
});

// ── today, and the deck cache ────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the TV link: today in the venue's zone, and the cached decks", () => {
  /** A division whose venue is in Kolkata (UTC+5:30) in an Amsterdam organisation, with one match at 23:30 venue time on
   *  7 November, one at 00:30 on the 8th and one with no time. Both instants are the SAME day in Amsterdam. */
  async function acrossMidnight() {
    const { auth } = await org();
    const comp = await competition(auth);
    const d = await division(auth, comp.id, "Alpha");
    await venueZone(auth, d.id, "Asia/Kolkata");
    const [late, early, untimed] = d.lines;
    await place(late!.id, "2026-11-07T18:00:00.000Z");
    await place(early!.id, "2026-11-07T19:00:00.000Z");
    await place(untimed!.id, null);
    return {
      auth, comp, d,
      late: matchups([late!])[0]!,
      early: matchups([early!])[0]!,
      untimed: matchups([untimed!])[0]!,
      before: new Date("2026-11-07T17:30:00.000Z"), // 23:00 in Kolkata on the 7th
      after: new Date("2026-11-07T18:40:00.000Z"), // 00:10 on the 8th
    };
  }

  it("the TV link's up next is today's in the venue zone", async () => {
    const m = await acrossMidnight();
    const link = await slideshowLink(m.auth, m.comp.id);
    const first = await tv(link, { now: m.before });
    expect(matchups(itemsOf(deckOf(first, m.d), "upnext"))).toEqual([m.late]);
    expect(first.nextRefreshAt).toBe("2026-11-07T18:30:00.000Z");
    expect(deckOf(first, m.d).timeZone).toBe("Asia/Kolkata");
    const second = await tv(link, { now: m.after });
    expect(matchups(itemsOf(deckOf(second, m.d), "upnext"))).toEqual([m.early]);
    expect(second.nextRefreshAt).toBe("2026-11-08T18:30:00.000Z");
    // The signed-in screen lists what is to come, whatever the day, and has no midnight of its own.
    const mine = await signedIn(m.auth, m.comp.id, undefined, m.after);
    expect(matchups(itemsOf(deckOf(mine, m.d), "upnext")).slice(0, 3)).toEqual([m.late, m.early, m.untimed]);
    expect(mine.nextRefreshAt).toBeNull();
  }, 120_000);

  it("the deck cache key changes with the venue day and carries the division tag", async () => {
    const m = await acrossMidnight();
    const link = await slideshowLink(m.auth, m.comp.id);
    probe.cached.length = 0;
    await tv(link, { now: m.before });
    await tv(link, { now: m.after });
    await tv(link, { locale: "es", now: m.after });
    await signedIn(m.auth, m.comp.id, undefined, m.after);
    const decks = probe.cached.filter((c) => c.keyParts[0] === "tv-channel-deck-v1");
    expect(decks.length, "calls seen").toBeGreaterThan(0);
    const key = (source: string, locale: string, day: string) => ["tv-channel-deck-v1", m.d.id, source, locale, `${day}@Asia/Kolkata`];
    expect(decks.map((c) => c.keyParts)).toEqual([
      key("tv", "en", "2026-11-07"),
      key("tv", "en", "2026-11-08"),
      key("tv", "es", "2026-11-08"),
      key("signed-in", "en", "2026-11-08"),
    ]);
    for (const c of decks) {
      expect(c.tags).toContain(divisionTag(m.d.id));
      expect(c.revalidate).toBe(30);
    }
  }, 120_000);

  it("a second read builds no deck again; after the tag is expired it does", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const bravo = await division(auth, comp.id, "Bravo", { sport: "football" });
    const link = await slideshowLink(auth, comp.id);
    probe.built.length = 0;
    const first = await tv(link, { now: NOW });
    // Asked for together, so which is built first is not fixed.
    expect([...probe.built].sort()).toEqual([alpha.id, bravo.id].sort());
    const again = await tv(link, { now: NOW });
    expect(probe.built, "a warm read builds nothing").toHaveLength(2);
    expect(again.divisions, "a stored deck reads back as it was built").toEqual(first.divisions);

    // A result through the scorer's door expires that division's tag, and no other.
    const line = alpha.lines[0]!;
    await playBadminton(auth, line.id, true);
    const scored = await tv(link, { now: NOW });
    expect(probe.built.slice(2)).toEqual([alpha.id]);
    expect(matchups(itemsOf(deckOf(scored, alpha), "results"))).toEqual(matchups([line]));

    // And an undo: the stored deck does not outlive the void.
    const events = await sql<{ id: string }[]>`select id from score_events where fixture_id = ${line.id} order by seq desc`;
    expect(events.length).toBeGreaterThan(0);
    await post(auth, line.id, "core.void", { event_id: events[0]!.id });
    const undone = await tv(link, { now: NOW });
    expect(probe.built.slice(3)).toEqual([alpha.id]);
    expect(itemsOf(deckOf(undone, alpha), "results")).toEqual([]);
  }, 120_000);

  it("a renamed division is on the screen under its new name on the next read", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const link = await slideshowLink(auth, comp.id);
    const named = (ch: ChannelData, name: string) => stringsOf(ch).filter((s) => s === name).length;
    expect(named(await tv(link, { now: NOW }), "Alpha"), "premise: the old name is on the screen").toBeGreaterThan(0);
    await patchDivision(auth, alpha.id, { name: "Premier" });
    const after = await tv(link, { now: NOW });
    expect(deckOf(after, alpha).divisionName).toBe("Premier");
    expect(named(after, "Alpha"), "nowhere in the stored slides either").toBe(0);
  }, 120_000);

  it("the link, the ticks, live matches, the frame's colour and sponsors are read on every call", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const bravo = await division(auth, comp.id, "Bravo");
    const link = await slideshowLink(auth, comp.id);
    const first = await tv(link, { now: NOW });
    expect([first.sponsors, first.themeStyle, first.live]).toEqual([[], null, []]);
    const builds = probe.built.length;

    // Raw writes, which expire nothing: only an uncached read can see them.
    await sql`update competitions set branding = ${sql.json({ colors: { primary: "#0a5c36" } })} where id = ${comp.id}`;
    await sql`insert into sponsors (org_id, competition_id, name, tier, status) values (${auth.orgId}, ${comp.id}, 'Acme', 'partner', 'active')`;
    await setStatus(alpha.lines[0]!.id, "in_play");
    await sql`update tv_links set division_ids = ${[alpha.id]}::uuid[] where id = ${link.id}`;
    const next = await tv(link, { now: NOW });
    expect(next.sponsors.map((s) => s.name)).toEqual(["Acme"]);
    expect(next.themeStyle?.["--ps-accent"]).toBe("#0a5c36");
    expect(liveIds(next)).toEqual([alpha.lines[0]!.id]);
    expect(ids(next)).toEqual([alpha.id]);
    expect(probe.built, "no deck was rebuilt for any of them").toHaveLength(builds);
    expect(bravo.id).not.toBe(alpha.id);
  }, 120_000);

  it("a warm read costs the same whatever the number of ticked divisions", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const made = [await division(auth, comp.id, "Alpha"), await division(auth, comp.id, "Bravo"), await division(auth, comp.id, "Cobalt")];
    const link = await slideshowLink(auth, comp.id);
    const warm = async (ticks: string[] | null) => {
      await setSlideshowDivisions(auth, link.id, ticks);
      await tv(link, { now: NOW });
      const before = statementCount();
      expect(ids(await tv(link, { now: NOW }))).toHaveLength(ticks?.length ?? made.length);
      return statementCount() - before;
    };
    const one = await warm([made[0]!.id]);
    expect(one).toBeGreaterThan(0);
    expect(await warm(null)).toBe(one);
  }, 120_000);
});

// ── live ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the channel's live list", () => {
  it("live matches of all ticked divisions are one list in start order, football carries a clock, chess carries neither clock nor elapsed", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    // Created football first, chess second: the kick-offs below run the other way.
    const football = await division(auth, comp.id, "Fox", { sport: "football" });
    const chess = await division(auth, comp.id, "Knight", { sport: "boardgame" });
    const badminton = await division(auth, comp.id, "Bird");
    const hallA = await createVenue(auth, { name: "Hall A", sort: 0 });
    const hallB = await createVenue(auth, { name: "Hall B", sort: 1 });
    const courtA = await createCourt(auth, hallA.id, { name: "Court 1", sort: 0, tags: [] });
    const courtB = await createCourt(auth, hallB.id, { name: "Court 1", sort: 0, tags: [] });

    const [c, b, f] = [chess.lines[0]!, badminton.lines[0]!, football.lines[0]!];
    await place(c.id, "2026-11-07T12:00:00.000Z", { id: courtA.id, venue_id: hallA.id });
    await place(b.id, "2026-11-07T09:00:00.000Z", { id: courtB.id, venue_id: hallB.id });
    await post(auth, c.id, "core.start");
    await post(auth, b.id, "core.start");
    await post(auth, f.id, "core.start");
    await post(auth, f.id, "football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
    // In play with no recorded kick-off: after every one that has, by planned time, the untimed one last.
    const [timedLate, untimed, timedEarly] = [football.lines[1]!, chess.lines[1]!, badminton.lines[1]!];
    await place(timedLate.id, "2026-11-07T11:00:00.000Z");
    await place(untimed.id, null);
    await place(timedEarly.id, "2026-11-07T08:00:00.000Z");
    for (const line of [timedLate, untimed, timedEarly]) await setStatus(line.id, "in_play");

    const now = new Date((await kickoffAt(b.id)).getTime() + 180_000);
    const link = await slideshowLink(auth, comp.id);
    const ch = await tv(link, { now });
    expect(liveIds(ch)).toEqual([c.id, b.id, f.id, timedEarly.id, timedLate.id, untimed.id]);
    expect(ch.live.slice(0, 3).map((l) => [l.sportKey, l.divisionName, l.courtName])).toEqual([
      ["boardgame", "Knight", "Court 1 (Hall A)"],
      ["badminton", "Bird", "Court 1 (Hall B)"],
      ["football", "Fox", ""],
    ]);
    const [chessLive, badmintonLive, footballLive] = ch.live.map((l) => l.match);
    expect(footballLive!.clock?.clock, "football's own clock").toMatchObject({ phase: "H1", running: true });
    expect(footballLive!.elapsed).toBeNull();
    expect([chessLive!.clock, chessLive!.elapsed], "chess has neither").toEqual([null, null]);
    expect([badmintonLive!.clock, badmintonLive!.elapsed], "the pair: a sport that counts time").toEqual([null, 180]);
    expect(chessLive!.sides.map((s) => s.name)).toEqual([c.home, c.away]);

    expect(liveIds(await signedIn(auth, comp.id, undefined, now))).toEqual(liveIds(ch));
    expect(liveIds((await present(orgSlug, comp.slug, undefined, now))!)).toEqual(liveIds(ch));
  }, 120_000);

  it("a match idle for 24 hours is live at no address: it is a Not finished Results row there, and a recent one is the only live match (#240)", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const idle = await division(auth, comp.id, "Idle");
    const recent = await division(auth, comp.id, "Recent");
    const [i, r] = [idle.lines[0]!, recent.lines[0]!];
    for (const line of [i, r]) {
      await post(auth, line.id, "core.start");
      await post(auth, line.id, "badminton.game.summary", { home: 21, away: 10 });
      await post(auth, line.id, "badminton.rally", { wonBy: line.homeId });
      expect((await sql<{ status: string }[]>`select status from fixtures where id = ${line.id}`)[0]!.status, "premise: in play").toBe("in_play");
    }
    // Only the state row is old: nothing about the fixture changes, which is the rule's whole point.
    await sql`update match_states set updated_at = now() - interval '25 hours' where fixture_id = ${i.id}`;
    const link = await slideshowLink(auth, comp.id);
    const reads: [string, ChannelData][] = [
      ["link", await tv(link, { now: NOW })],
      ["signed in", await signedIn(auth, comp.id, undefined, NOW)],
      ["public", (await present(orgSlug, comp.slug, undefined, NOW))!],
    ];
    for (const [who, ch] of reads) {
      expect(liveIds(ch), `${who}: the recent match is the only live one`).toEqual([r.id]);
      const filed = itemsOf(deckOf(ch, idle), "results");
      expect(matchups(filed), `${who}: the idle match is a Results row`).toEqual([`${i.home} v ${i.away}`]);
      expect(filed.map((x) => [x.status, x.notFinished]), who).toEqual([["in_play", true]]);
      expect(matchups(itemsOf(deckOf(ch, idle), "upnext")), `${who}: never Up next`).not.toContain(`${i.home} v ${i.away}`);
      expect(itemsOf(deckOf(ch, recent), "results"), `${who}: a recent match is on no list, the Live scene has it`).toEqual([]);
    }
    expect(reads.length, "anti-vacuity: three addresses read").toBe(3);
  }, 180_000);

  it("its scope is taken literally: no division, no fixture, another organisation, setup and archived are each nothing", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const setup = await division(auth, comp.id, "Bravo", { status: "setup" });
    const gone = await division(auth, comp.id, "Cobalt", { status: "scheduled" });
    for (const d of [alpha, setup, gone]) await setStatus(d.lines[0]!.id, "in_play");
    await archiveDivision(auth, gone.id);
    const scope = { orgId: auth.orgId, competitionId: comp.id, divisionIds: [alpha.id, setup.id, gone.id] };
    const read = (over: Partial<Parameters<typeof liveCourtMatches>[0]> = {}) =>
      request(async () => (await liveCourtMatches({ ...scope, ...over }, NOW)).map((l) => l.match.fixtureId));

    expect(await read(), "the pair: the one published, running division").toEqual([alpha.lines[0]!.id]);
    expect(await read({ divisionIds: [] }), "no division is not every division").toEqual([]);
    expect(await read({ divisionIds: [setup.id, gone.id] })).toEqual([]);
    expect(await read({ fixtureIds: new Set() }), "no fixture is not every fixture").toEqual([]);
    expect(await read({ fixtureIds: new Set([alpha.lines[0]!.id]) })).toEqual([alpha.lines[0]!.id]);
    expect(await read({ orgId: (await org()).auth.orgId }), "another organisation's id").toEqual([]);
    const other = await competition(auth);
    expect(await read({ competitionId: other.id }), "another competition").toEqual([]);
  }, 120_000);
});

// ── names ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the names on a venue screen", () => {
  it("no unmasked name on the TV link", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    // A youth knockout, played out (a bracket and a champion), and a youth league with every list.
    const cup = await division(auth, comp.id, "Cadets", {
      stage: "knockout", youth: true,
      names: ["Zorana Quillfeather", "Piet Marrowby", "Ines Thistlewood", "Olu Pennyfarthing"],
    });
    for (const semi of cup.lines) await playBadminton(auth, semi.id, true);
    const [final] = (await linesOf(cup.id)).filter((l) => !cup.lines.some((s) => s.id === l.id));
    await playBadminton(auth, final!.id, true);
    await completeStage(auth, cup.stageId);
    // An adult league with one opted-out player, and one who has not opted out (yet).
    const league = await division(auth, comp.id, "Adults", {
      names: ["Miles Gloamsworth", "Ada Brackenridge", "Sol Fairweather", "Uma Hollowell"],
    });
    const person = async (fullName: string): Promise<string> =>
      (await sql<{ id: string }[]>`select id from persons where org_id = ${auth.orgId} and full_name = ${fullName}`)[0]!.id;
    await patchPerson(auth, await person("Miles Gloamsworth"), { consent: { public_name: false } });
    // The opted-out player: one result, one match in play, the rest to come.
    const mine = league.lines.filter((l) => [l.home, l.away].includes("Miles Gloamsworth"));
    expect(mine).toHaveLength(3);
    await playBadminton(auth, mine[0]!.id, true);
    await post(auth, mine[1]!.id, "core.start");
    await place(mine[2]!.id, "2026-11-07T12:00:00.000Z");
    const link = await slideshowLink(auth, comp.id);

    const hidden = ["Quillfeather", "Marrowby", "Thistlewood", "Pennyfarthing", "Gloamsworth"];
    const scan = (label: string, ch: ChannelData): number => {
      const strings = stringsOf(ch);
      expect(strings.length, `${label}: strings scanned`).toBeGreaterThan(0);
      for (const surname of hidden) expect(strings.filter((s) => s.includes(surname)), `${label}: ${surname}`).toEqual([]);
      return strings.length;
    };
    const ch = await tv(link, { now: NOW });
    let scanned = scan("tv link", ch);
    scanned += scan("signed in", await signedIn(auth, comp.id, undefined, NOW));
    scanned += scan("public", (await present(orgSlug, comp.slug, undefined, NOW))!);
    expect(scanned).toBeGreaterThan(300);

    // The scan looked where the names are: each of those players is on the screen, masked.
    const youth = deckOf(ch, cup);
    const adults = deckOf(ch, league);
    const surfaces: Record<string, unknown> = {
      bracket: youth.slides.filter((s) => s.kind === "bracket"),
      crown: youth.crown,
      table: adults.slides.filter((s) => s.kind === "standings"),
      results: itemsOf(adults, "results"),
      upNext: itemsOf(adults, "upnext"),
      live: ch.live,
    };
    for (const [surface, value] of Object.entries(surfaces)) {
      const masked = ["bracket", "crown"].includes(surface) ? ["Zorana Q.", "Piet M.", "Ines T.", "Olu P."] : ["Miles G."];
      expect(masked.flatMap((m) => mentions(value, m)).length, `${surface} names a masked player`).toBeGreaterThan(0);
    }
    expect(Object.keys(surfaces)).toHaveLength(6);
    expect(mentions(ch, "Ada Brackenridge").length, "the pair: nobody else is cut").toBeGreaterThan(0);

    // An opt-out after the deck is stored: the next read is masked.
    await patchPerson(auth, await person("Ada Brackenridge"), { consent: { public_name: false } });
    const after = await tv(link, { now: NOW });
    expect(mentions(after, "Brackenridge")).toEqual([]);
    expect(mentions(after, "Ada B.").length).toBeGreaterThan(0);
  }, 180_000);
});

// ── the three addresses ──────────────────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!HAS_DB)("the three addresses", () => {
  it("public: a private competition answers null; the live list holds only fixtures the public read returned; sponsors empty", async () => {
    const { auth, orgSlug } = await org();
    const hidden = await competition(auth);
    const inHidden = await division(auth, hidden.id, "Alpha");
    expect(await present(orgSlug, hidden.slug)).toBeNull();
    expect(await present(orgSlug, hidden.slug, inHidden.slug)).toBeNull();

    const comp = await competition(auth, "public");
    const alpha = await division(auth, comp.id, "Alpha");
    await post(auth, alpha.lines[0]!.id, "core.start");
    await createSponsor(auth, { name: "Acme", tier: "partner", status: "active", competition_id: comp.id } as never);
    expect(await present(orgSlug, "no-such-competition")).toBeNull();
    expect(await present(orgSlug, comp.slug, "no-such-division")).toBeNull();
    const first = (await present(orgSlug, comp.slug))!;
    expect(first).toMatchObject({ state: "on_air", competitionId: comp.id, locale: "en", sponsors: [], nextRefreshAt: null });
    expect(liveIds(first)).toEqual([alpha.lines[0]!.id]);
    expect((await signedIn(auth, comp.id)).sponsors.map((s) => s.name), "the pair: there is a sponsor").toEqual(["Acme"]);

    // A match in play that the stored public read has not seen (a raw row expires nothing).
    const [copy] = await sql<{ id: string }[]>`
      insert into fixtures (org_id, division_id, stage_id, round_no, seq_in_round, home_entrant_id, away_entrant_id, status)
      select org_id, division_id, stage_id, 99, 1, home_entrant_id, away_entrant_id, 'in_play' from fixtures where id = ${alpha.lines[1]!.id}
      returning id`;
    const second = (await present(orgSlug, comp.slug))!;
    expect(liveIds(second)).toEqual([alpha.lines[0]!.id]);
    expect(liveIds(await signedIn(auth, comp.id)), "premise: it is in play").toContain(copy!.id);
  }, 120_000);

  it("public and signed-in share the order — divisions by created_at, id; a division address answers that division alone", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const made = [await division(auth, comp.id, "Alpha"), await division(auth, comp.id, "Bravo"), await division(auth, comp.id, "Cobalt")];
    const [alpha, bravo, cobalt] = made as [Div, Div, Div];
    // Cobalt is the oldest; Alpha and Bravo share one instant, so their ids decide.
    await sql`update divisions set created_at = '2026-01-01T00:00:00Z' where id = ${cobalt.id}`;
    await sql`update divisions set created_at = '2026-02-01T00:00:00Z' where id in ${sql([alpha.id, bravo.id])}`;
    const order = [cobalt.id, ...[alpha.id, bravo.id].sort()];
    for (const d of made) await post(auth, d.lines[0]!.id, "core.start");
    const link = await slideshowLink(auth, comp.id);

    const answers = [await signedIn(auth, comp.id), (await present(orgSlug, comp.slug))!, await tv(link)];
    for (const ch of answers) expect(ids(ch)).toEqual(order);
    expect(answers).toHaveLength(3);

    const one = [await signedIn(auth, comp.id, bravo.id), (await present(orgSlug, comp.slug, bravo.slug))!];
    for (const ch of one) {
      expect(ids(ch)).toEqual([bravo.id]);
      expect(liveIds(ch)).toEqual([bravo.lines[0]!.id]);
      expect(ch.competitionName).toBe(comp.name);
    }
    expect(one).toHaveLength(2);

    const elsewhere = await division(auth, (await competition(auth)).id, "Delta");
    await expect(signedIn(auth, comp.id, elsewhere.id)).rejects.toMatchObject({ status: 404 });
    await expect(signedIn((await org()).auth, comp.id)).rejects.toMatchObject({ status: 404 });

    // An archived division leaves the competition's screen and keeps its own address, as the signed-in board does.
    await sql`update divisions set archived_at = now() where id = ${alpha.id}`;
    expect(ids(await signedIn(auth, comp.id))).toEqual(order.filter((id) => id !== alpha.id));
    expect(ids(await signedIn(auth, comp.id, alpha.id))).toEqual([alpha.id]);
  }, 120_000);

  it("a division still in setup goes on none of the three addresses; one that is published and not started does; its own address holds, on air with nothing in rotation", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const running = await division(auth, comp.id, "Alpha");
    await post(auth, running.lines[0]!.id, "core.start");
    const waiting = await division(auth, comp.id, "Bravo", { status: "scheduled" });
    const setup = await division(auth, comp.id, "Cobalt", { status: "setup" });
    expect(await sql`select status from divisions where id = ${setup.id}`, "premise: it really is in setup").toEqual([{ status: "setup" }]);
    const link = await slideshowLink(auth, comp.id);

    const answers = { "signed-in": await signedIn(auth, comp.id), present: (await present(orgSlug, comp.slug))!, "TV link": await tv(link, { now: NOW }) };
    let checked = 0;
    for (const [address, ch] of Object.entries(answers)) {
      expect(ids(ch), `${address}: the running and the published-and-waiting division air, the one in setup does not`).toEqual([running.id, waiting.id]);
      expect(mentions(ch, setup.name), `${address}: nothing of the division in setup`).toEqual([]);
      expect(mentions(ch, waiting.name).length, `${address}: the pair, the waiting division is on the screen`).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBe(3);

    // Its own address is not a 404: the division exists. It holds: on air, no deck, nothing live, the competition's name.
    const own = [await signedIn(auth, comp.id, setup.id), (await present(orgSlug, comp.slug, setup.slug))!];
    for (const ch of own) expect(ch).toMatchObject({ state: "on_air", competitionName: comp.name, divisions: [], live: [] });
    expect(own).toHaveLength(2);
    expect(ids(await signedIn(auth, comp.id, waiting.id)), "the pair: a published division's own address airs it").toEqual([waiting.id]);
    // And a division that is not there at all is still refused, not held.
    expect(await present(orgSlug, comp.slug, "no-such-division")).toBeNull();
    await expect(signedIn(auth, comp.id, randomUUID())).rejects.toMatchObject({ status: 404 });
  }, 120_000);

  it("a competition whose only division is in setup is on air with none, at all three addresses, and the screen holds on its holding scene", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const setup = await division(auth, comp.id, "Cobalt", { status: "setup" });
    const answers = [
      await signedIn(auth, comp.id),
      (await present(orgSlug, comp.slug))!,
      await tv(await slideshowLink(auth, comp.id), { now: NOW }),
    ];
    for (const ch of answers) {
      expect(ch, "on air with nothing to rotate").toMatchObject({ state: "on_air", competitionId: comp.id, competitionName: comp.name, divisions: [], live: [] });
      expect(mentions(ch, setup.name)).toEqual([]);
      // Through the real playlist: one holding turn, never an empty list or a blank screen.
      expect(playlistOf(ch as never).main.map((t) => t.kind)).toEqual(["holding"]);
    }
    expect(answers).toHaveLength(3);
  }, 120_000);

  it("the TV link answers in the language it is asked in, with round names; the signed-in screen keeps English and round codes", async () => {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const alpha = await division(auth, comp.id, "Alpha");
    await playBadminton(auth, alpha.lines[0]!.id, true);
    await place(alpha.lines[1]!.id, "2026-11-07T12:00:00.000Z");
    const link = await slideshowLink(auth, comp.id);
    const titles = (ch: ChannelData) => deckOf(ch, alpha).slides.flatMap((s) => (s.kind === "fixtures" ? [s.title] : []));
    const expected = (locale: Locale) => [msgFor(locale, "slideshow.slide.latestResults"), msgFor(locale, "slideshow.slide.comingUp")];
    expect(expected("es"), "premise: the two languages differ").not.toEqual(expected("en"));

    for (const locale of ["en", "es", "en"] as const) {
      const ch = await tv(link, { locale, now: NOW });
      expect([ch.locale, titles(ch)], locale).toEqual([locale, expected(locale)]);
      expect(itemsOf(deckOf(ch, alpha), "upnext")[0]!.roundName, "a round name").toBeTruthy();
    }
    const mine = await signedIn(auth, comp.id, undefined, NOW);
    expect([mine.locale, titles(mine)]).toEqual(["en", expected("en")]);
    expect(itemsOf(deckOf(mine, alpha), "upnext")[0]).not.toHaveProperty("roundName");

    await sql`update organizations set default_locale = 'es' where slug = ${orgSlug}`;
    const spanish = await competition(auth, "public");
    expect((await present(orgSlug, spanish.slug))!.locale, "public Present is in the organisation's language").toBe("es");
  }, 120_000);

  it("a paid organisation's colour and crest are on the frame; a community one keeps the default colour", async () => {
    let checked = 0;
    for (const plan of ["pro", "community"] as const) {
      const { auth, orgSlug } = await org({ plan });
      await sql`
        update organizations set branding = ${sql.json({ colors: { primary: "#0a5c36" } })}, logo_url = 'https://cdn.test/crest.png'
         where id = ${auth.orgId}`;
      // The organisation's colour, then a competition's own over it.
      for (const own of [null, "#7a1f5c"]) {
        const comp = await competition(auth, "public");
        if (own !== null) await sql`update competitions set branding = ${sql.json({ colors: { primary: own } })} where id = ${comp.id}`;
        const link = await slideshowLink(auth, comp.id);
        const answers = [await signedIn(auth, comp.id), await tv(link), (await present(orgSlug, comp.slug))!];
        for (const ch of answers) {
          // The logo is on every plan; the colour is a paid one (`dashboard.theme`).
          expect(ch.crestUrl, `${plan}: crest`).toBe("https://cdn.test/crest.png");
          expect(ch.themeStyle?.["--ps-accent"] ?? null, `${plan}, own ${own}: colour`).toBe(plan === "pro" ? (own ?? "#0a5c36") : null);
          checked++;
        }
      }
    }
    expect(checked).toBe(12);
  }, 120_000);

  it("a twelve-division channel answer is under 300 KB", async () => {
    const DIVISIONS = 12;
    const { auth, orgSlug } = await org();
    // The subject is the size of the answer, not the plan: Pro holds fewer divisions in a competition than twelve.
    await liftPlanCap(auth.orgId, "divisions.per_competition.max", DIVISIONS);
    const comp = await competition(auth, "public");
    const hall = await createVenue(auth, { name: "Riverside Sports Hall", sort: 0 });
    const court = await createCourt(auth, hall.id, { name: "Show Court", sort: 0, tags: [] });
    const made: Div[] = [];
    for (let i = 1; i <= DIVISIONS; i++) {
      const name = `Mixed Doubles Group ${String(i).padStart(2, "0")}`;
      const d = await division(auth, comp.id, name, {
        names: Array.from({ length: 12 }, (_, j) => `Alexandria Featherstonehaugh ${i}-${j + 1}`),
      });
      for (const line of d.lines.slice(0, 5)) await playBadminton(auth, line.id, true);
      for (const line of d.lines.slice(5, 14)) await place(line.id, "2026-11-07T12:00:00.000Z", { id: court.id, venue_id: hall.id });
      await post(auth, d.lines[5]!.id, "core.start");
      made.push(d);
    }
    const link = await slideshowLink(auth, comp.id);
    const answers = {
      tv: await tv(link, { now: NOW }),
      signedIn: await signedIn(auth, comp.id, undefined, NOW),
      present: (await present(orgSlug, comp.slug, undefined, NOW))!,
    };
    for (const [label, ch] of Object.entries(answers)) {
      expect(ids(ch), label).toEqual(made.map((d) => d.id));
      // A full answer, or the size says nothing.
      for (const d of made) {
        expect([itemsOf(deckOf(ch, d), "results").length, itemsOf(deckOf(ch, d), "upnext").length], `${label} ${d.name}`).toEqual([5, 6]);
      }
      expect(ch.live, label).toHaveLength(12);
      const bytes = Buffer.byteLength(JSON.stringify(ch), "utf8");
      console.info(`twelve divisions, ${label}: ${bytes} bytes`);
      expect(bytes, label).toBeLessThan(300 * 1024);
    }
  }, 600_000);
});

// ── building the decks: one at a time, and one division's fault is its own ───────────────────────────────────────────────

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
const until = async (what: string, ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await pause(10);
  expect(ready(), what).toBe(true);
};
/** Start counting afresh, with every build slowed enough that two at once would be seen. */
function watchBuilds(): void {
  Object.assign(probe, { built: [], running: 0, peak: 0, finished: 0, before: () => pause(20), after: null });
}
function stopWatching(): void {
  Object.assign(probe, { before: null, after: null, preamble: null });
}
/** Stale as `revalidateTag(tag, "max")` leaves it: answered, and rebuilt behind the answer. A tag marked in the same millisecond
 *  an entry was stored does not count against it, hence the pause. */
const markStale = async (divisions: readonly Div[]) => {
  await pause(5);
  for (const d of divisions) revalidateTag(divisionTag(d.id), "max");
  await pause(5);
};

describe.skipIf(!HAS_DB)("the channel's deck builds", () => {
  async function fourDivisions() {
    const { auth, orgSlug } = await org();
    const comp = await competition(auth, "public");
    const made: Div[] = [];
    for (const name of ["Alpha", "Bravo", "Cobalt", "Delta"]) made.push(await division(auth, comp.id, name));
    return { auth, orgSlug, comp, made, link: await slideshowLink(auth, comp.id) };
  }

  it("stale decks are answered at once and rebuilt no more than two at a time", async () => {
    const { made, link } = await fourDivisions();
    await tv(link, { now: NOW });
    await markStale(made);
    watchBuilds();
    let builtByTheAnswer = -1;
    const ch = await request(async () => {
      const out = await tvChannel(link, { locale: "en" }, NOW);
      builtByTheAnswer = probe.finished;
      return out;
    });
    stopWatching();
    expect(ids(ch)).toEqual(made.map((d) => d.id));
    expect(builtByTheAnswer, "premise: the answer did not wait for the rebuilds").toBeLessThan(made.length);
    expect([...probe.built].sort()).toEqual(made.map((d) => d.id).sort());
    expect(probe.peak, "builds at once").toBe(2);
  }, 120_000);

  it("two screens at once share the builds, cold or stale", async () => {
    const { made, link } = await fourDivisions();
    let checked = 0;
    for (const state of ["cold", "stale"] as const) {
      if (state === "stale") await markStale(made);
      watchBuilds();
      const both = await Promise.all([tv(link, { now: NOW }), tv(link, { now: NOW })]);
      stopWatching();
      for (const ch of both) expect(ids(ch), state).toEqual(made.map((d) => d.id));
      // Each division once, and at most the two already running when the second screen came are built again.
      for (const d of made) expect(probe.built.filter((id) => id === d.id).length, `${state}: ${d.name}`).toBeGreaterThan(0);
      expect(probe.built.length, `${state}: builds`).toBeLessThanOrEqual(made.length + 2);
      expect(probe.peak, `${state}: builds at once`).toBeLessThanOrEqual(2);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it("a read asks for all its divisions up front: one held build does not hold the rest", async () => {
    const { made, link } = await fourDivisions();
    const held = gate();
    watchBuilds();
    probe.before = async () => {
      if (probe.built.length === 1) await held.promise;
    };
    const read = tv(link, { now: NOW });
    await until("the other three are built beside the held one", () => probe.built.length === 4 && probe.finished === 3);
    held.open();
    expect(ids(await read)).toEqual(made.map((d) => d.id));
    stopWatching();
  }, 120_000);

  it("a screen whose read began before another's build does not take that build once a result has landed", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const link = await slideshowLink(auth, comp.id);
    const preamble = gate();
    const building = gate();
    watchBuilds();
    let preambles = 0;
    probe.preamble = async () => {
      if (++preambles === 1) await preamble.promise;
    };
    probe.after = async () => {
      if (probe.built.length === 1) await building.promise;
    };
    // B begins its read and is still short of the division; then A's build of it starts and reads.
    const b = tv(link, { now: NOW });
    await until("B is in its preamble", () => preambles === 1);
    const a = tv(link, { now: NOW });
    await until("A's build has read", () => probe.built.length === 1);
    await pause(200);
    await playBadminton(auth, alpha.lines[0]!.id, true);
    preamble.open();
    await pause(300);
    building.open();
    const [fromA, fromB] = await Promise.all([a, b]);
    stopWatching();
    expect(itemsOf(deckOf(fromA, alpha), "results"), "premise: A read before the result").toEqual([]);
    expect(matchups(itemsOf(deckOf(fromB, alpha), "results"))).toEqual(matchups([alpha.lines[0]!]));
    expect(matchups(itemsOf(deckOf(await tv(link, { now: NOW }), alpha), "results")), "what is stored").toHaveLength(1);
  }, 120_000);

  it("a read made after a result does not take the build that started before it", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const alpha = await division(auth, comp.id, "Alpha");
    const link = await slideshowLink(auth, comp.id);
    const held = gate();
    watchBuilds();
    // The first build has READ the division and not yet handed it over.
    probe.after = async () => {
      if (probe.built.length === 1) await held.promise;
    };
    const first = tv(link, { now: NOW });
    await until("the first build has read", () => probe.built.length === 1 && probe.running === 1);
    await pause(200);
    await playBadminton(auth, alpha.lines[0]!.id, true);
    const second = tv(link, { now: NOW });
    await pause(200);
    held.open();
    const [before, afterwards] = await Promise.all([first, second]);
    stopWatching();
    expect(itemsOf(deckOf(before, alpha), "results"), "premise: the first build read before the result").toEqual([]);
    expect(matchups(itemsOf(deckOf(afterwards, alpha), "results"))).toEqual(matchups([alpha.lines[0]!]));
    expect(probe.built).toHaveLength(2);
    // And what is stored is the newer one.
    expect(matchups(itemsOf(deckOf(await tv(link, { now: NOW }), alpha), "results"))).toHaveLength(1);
    expect(probe.built).toHaveLength(2);
  }, 120_000);

  it("a build that waited its turn reads the division as it is then", async () => {
    const { auth } = await org();
    const comp = await competition(auth);
    const made = [await division(auth, comp.id, "Alpha"), await division(auth, comp.id, "Bravo"), await division(auth, comp.id, "Cobalt")];
    const link = await slideshowLink(auth, comp.id);
    await tv(link, { now: NOW });
    await markStale(made);
    const held = gate();
    watchBuilds();
    probe.before = async () => {
      if (probe.built.length <= 2) await held.promise;
    };
    // Two rebuilds are held, one a lane; the third waits behind them, asked for under its old name.
    const first = tv(link, { now: NOW });
    await until("both lanes are busy", () => probe.built.length === 2);
    await pause(200);
    const third = made.find((d) => !probe.built.includes(d.id))!;
    await patchDivision(auth, third.id, { name: "Premier" });
    const second = tv(link, { now: NOW });
    await pause(300);
    held.open();
    const [, afterwards] = await Promise.all([first, second]);
    stopWatching();
    expect(deckOf(afterwards, third).divisionName).toBe("Premier");
  }, 120_000);

  it("one division's failed build drops that division alone, is not stored, and is logged", async () => {
    const { orgSlug, comp, made, link } = await fourDivisions();
    const [alpha, bravo] = made as [Div, Div];
    const others = made.filter((d) => d.id !== bravo.id).map((d) => d.id);
    watchBuilds();
    probe.before = async (id) => {
      if (id === bravo.id) throw new Error("standings recompute failed");
    };
    vi.mocked(log.warn).mockClear();
    const ch = await tv(link, { now: NOW });
    expect(ch.state).toBe("on_air");
    expect(ids(ch)).toEqual(others);
    expect(vi.mocked(log.warn).mock.calls.map(([context]) => (context as unknown as { divisionId?: string }).divisionId)).toEqual([bravo.id]);
    const open = (await present(orgSlug, comp.slug, undefined, NOW))!;
    expect(ids(open), "public Present too").toEqual(others);

    stopWatching();
    probe.built = [];
    const mended = await tv(link, { now: NOW });
    expect(ids(mended)).toEqual(made.map((d) => d.id));
    expect(probe.built, "only the failed one is built again").toEqual([bravo.id]);
    expect(alpha.id).not.toBe(bravo.id);
  }, 120_000);

  it("a division deleted between the list and its build is left off, and the rest air", async () => {
    const { auth, made, link } = await fourDivisions();
    const [alpha, bravo, cobalt, delta] = made as [Div, Div, Div, Div];
    watchBuilds();
    const purge = async () => {
      await archiveDivision(auth, cobalt.id);
      await sql`update divisions set archived_at = now() - interval '31 days' where id = ${cobalt.id}`;
      await deleteDivision(auth, cobalt.id);
    };
    // The list has been read; no build reads anything until the division is gone.
    let purged: Promise<void> | null = null;
    probe.before = () => (purged ??= purge());
    const ch = await signedIn(auth, link.competitionId!, undefined, NOW);
    stopWatching();
    expect(await sql`select 1 from divisions where id = ${cobalt.id}`, "premise: it is gone").toHaveLength(0);
    expect(ids(ch)).toEqual([alpha.id, bravo.id, delta.id]);
  }, 120_000);
});
