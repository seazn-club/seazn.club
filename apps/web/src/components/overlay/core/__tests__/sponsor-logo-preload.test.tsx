// Per-sport overlay T4 (R57, owner 2026-11-30) — the overlay page asks for every on-stream sponsor's logo when the stream
// starts and again when `sponsors_changed` adds one, so no image downloads mid-stream and no card airs with a blank logo.
//
// THE REAL PATH, with ONE substitution (the network hop), as `overlay-stage-undo-moments.test.tsx` drives it: the phone
// page's server render is the REAL `loadOverlayLiveData` on the phone's door (`{ relay: true }`); every later read is the
// REAL overlay route behind a real phone key, reached by the REAL channel connector and mint over 4b's fake socket; the
// REAL `PhoneOverlayStage` → core decides what it asks for. The browser's `Image` is a RECORDING stub (every `src`
// assignment and every `decode()` call, logged), installed per row and restored after it.
//
// THE EXPECTED SET IS READ BACK FROM THE TABLE (TEST-STRATEGY rule 2): the `sponsors` rows this file seeded that are ticked
// and have a logo, deduplicated — never the plan builder's cards, never the hook's own list.
//
// Rows, named and counted (`ran` pins exactly five): PL0 the empty case first; PL1 at load; PL2 `sponsors_changed` adds
// one; PL3 a plan fallback between two known reads; PL4 the logo-less and the unticked cards.
//
// ONE SPORT, on purpose: the preload reads the plan's CARDS, which no sport shapes; volleyball's timeout is a one-event
// minor break, the shortest way to put PL4's logo-less card on air.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The one-shot fault (L7's stub): `loadFixtureSponsorPlan` rejects once, so the route answers `fellBack: ["plan"]`. */
const F = vi.hoisted(() => ({ plan: false, fired: [] as string[] }));

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/server/sponsors/assign", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/assign")>();
  return {
    ...actual,
    loadFixtureSponsorPlan: (...args: Parameters<typeof actual.loadFixtureSponsorPlan>) => {
      if (F.plan) {
        F.plan = false;
        F.fired.push("plan");
        return Promise.reject(new Error("the sponsor plan failed"));
      }
      return actual.loadFixtureSponsorPlan(...args);
    },
  };
});

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { connectionOptions, sql } from "@/lib/db";
import { log } from "@/server/logger";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { startDivision } from "@/server/usecases/schedule";
import { scoreEvent } from "@/server/usecases/scoring";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadOverlayLiveData } from "@/server/overlay/load";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { GET as tokenRoute } from "@/app/api/v1/public/fixtures/[id]/realtime-token/route";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { broadcast, sponsorsMessage } from "@/lib/realtime";
import { SPONSOR_TIER_WEIGHTS, type SponsorTier } from "@/lib/sponsor-tiers";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { insertStreamCode } from "@/server/relay/secret-columns";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import { ensureRelaySecret } from "@/server/overlay/__tests__/_relay-overlay-rig";
import { PhoneOverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { SetSponsor } from "../../designs/set/sponsor-look";
import { expandDesigns, frameOf } from "../../__tests__/_design-tree";
import { realPathHarness, type RealPath } from "../../__tests__/_live-harness";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../../dictionaries/en/public.json"), "utf8"));

// ---------------------------------------------------------------------------------------------------------------------
// The browser's `Image`, recording. The hook under test may only reach the network through it.
// ---------------------------------------------------------------------------------------------------------------------
const requested: string[] = [];
const decoded: string[] = [];
class RecordingImage {
  #src = "";
  set src(v: string) {
    this.#src = v;
    requested.push(v);
  }
  get src(): string {
    return this.#src;
  }
  decode(): Promise<void> {
    decoded.push(this.#src);
    return Promise.resolve();
  }
}
const G = globalThis as { Image?: unknown };
const hadImage = "Image" in G;
const realImage = G.Image;

// ---------------------------------------------------------------------------------------------------------------------
// The network hop (overlay-stage-undo-moments.test.tsx's): the overlay read and the token request reach their route
// handlers in-process; every overlay answer is recorded, every request tracked so a read can be awaited to completion.
// ---------------------------------------------------------------------------------------------------------------------
const OVERLAY_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/overlay(\?.*)?$/;
const TOKEN_PATH = /^\/api\/v1\/public\/fixtures\/([0-9a-f-]{36})\/realtime-token(\?.*)?$/;
const inflight = new Set<Promise<unknown>>();
let reads = 0;
let mints: number[] = [];
let answers: string[] = [];
const realFetch = globalThis.fetch;
let restoreSecret: () => void = () => {};
let harnesses: RealPath[] = [];
let islands: { unmount(): void }[] = [];
const lastData = (): OverlayLiveData => {
  const a = answers.at(-1);
  if (a === undefined) throw new Error("rig: the route has given no answer yet");
  return (JSON.parse(a) as { data: OverlayLiveData }).data;
};

beforeEach(() => {
  reads = 0;
  mints = [];
  answers = [];
  requested.length = 0;
  decoded.length = 0;
  F.plan = false;
  F.fired = [];
  G.Image = RecordingImage;
  restoreSecret = ensureRelaySecret();
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY", "");
  vi.stubEnv("SUPABASE_JWT_PRIVATE_KEY_B64", "");
  vi.stubEnv("SUPABASE_JWT_SECRET", "t4-preload-harness-shared-secret-0123456789abcdef");
  vi.stubEnv("REALTIME_PUBLISH", "off");
  // The plan fault logs on purpose (the loader's own record of a fallback); a passing run stays quiet.
  vi.spyOn(log, "error").mockImplementation(() => undefined as never);
  vi.spyOn(log, "warn").mockImplementation(() => undefined as never);
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    const req = new Request(`https://test.local${url}`, { headers: { "x-forwarded-for": "10.0.4.57" } });
    let p: Promise<Response>;
    const overlay = OVERLAY_PATH.exec(url);
    const token = TOKEN_PATH.exec(url);
    if (overlay) {
      reads++;
      p = overlayRoute(req, { params: Promise.resolve({ id: overlay[1]! }) }).then(async (res) => {
        answers.push(await res.clone().text());
        return res;
      });
    } else if (token) {
      p = tokenRoute(req, { params: Promise.resolve({ id: token[1]! }) }).then((res) => {
        mints.push(res.status);
        return res;
      });
    } else {
      throw new Error(`unexpected fetch in the logo preload test: ${url}`);
    }
    inflight.add(p);
    void p.finally(() => inflight.delete(p)).catch(() => {});
    return p;
  }) as typeof fetch;
});
afterEach(() => {
  for (const i of islands) {
    try {
      i.unmount();
    } catch {
      /* a row that failed before its own unmount */
    }
  }
  islands = [];
  for (const h of harnesses) h.stop();
  harnesses = [];
  globalThis.fetch = realFetch;
  if (hadImage) G.Image = realImage;
  else delete G.Image;
  restoreSecret();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Let every request in flight land and the hook's state after it (T2's `settle`). */
async function settle(): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 600; i++) {
    if (inflight.size > 0) await Promise.allSettled([...inflight]);
    await new Promise((r) => setImmediate(r));
    const before = reads + mints.length;
    await vi.advanceTimersByTimeAsync(quiet >= 3 ? 1 : 0);
    await new Promise((r) => setImmediate(r));
    quiet = inflight.size === 0 && reads + mints.length === before ? quiet + 1 : 0;
    if (quiet >= 8) return;
  }
  throw new Error("overlay reads never settled");
}
/** Await a database call made while the page's clock is fake (T3's `pumped`). */
async function pumped<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => {
    done = true;
  });
  while (!done) {
    await new Promise((r) => setImmediate(r));
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  }
  return q;
}
const POOL_SLOTS = connectionOptions(process.env.DATABASE_URL ?? "").max;
async function keepPoolOpen(): Promise<void> {
  await pumped(Promise.all(Array.from({ length: POOL_SLOTS }, () => sql`select pg_sleep(0.01)`)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Seed: a PUBLIC volleyball competition on a pro org (tiers allowed), Busy, and the sponsors a row names — each with its
// tier, its tick and its logo (`logo_path` holds the logo's public URL, card-source.ts).
// ---------------------------------------------------------------------------------------------------------------------
interface SponsorSeed { name: string; tier: SponsorTier; onStream: boolean; logo: string | null }
interface Rig { auth: AuthCtx; fixtureId: string; home: string; away: string; ids: Map<string, string> }
const logo = (tag: string) => `https://cdn.example.test/logos/${tag}-${randomUUID().slice(0, 8)}.png`;

async function seedRig(seeds: readonly SponsorSeed[]): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === "volleyball");
  if (!mod) throw new Error("no builtin module volleyball");
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Preload Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open", sport_key: "volleyball", variant_key: "indoor", config: (mod.variants as Record<string, unknown>).indoor as Record<string, unknown>,
  } as never);
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, ["Home", "Away"].map((name, i) => ({ kind, display_name: `${name} ${suffix}`, seed: i + 1, members: [] })) as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string | null; away_entrant_id: string | null };
  if (!fx.home_entrant_id || !fx.away_entrant_id) throw new Error("rig: the fixture must seat both entrants");
  await startDivision(auth, division.id);
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${auth.orgId}, true, 'busy')`;
  const r: Rig = { auth, fixtureId: fx.id, home: fx.home_entrant_id, away: fx.away_entrant_id, ids: new Map() };
  for (const s of seeds) await addSponsor(r, s);
  return r;
}
async function addSponsor(r: Rig, s: SponsorSeed): Promise<string> {
  const [row] = await pumped(sql<{ id: string }[]>`
    insert into sponsors (org_id, name, url, tier, on_stream, logo_path)
    values (${r.auth.orgId}, ${s.name}, ${"https://example.com/" + encodeURIComponent(s.name)}, ${s.tier}, ${s.onStream}, ${s.logo})
    returning id`);
  r.ids.set(s.name, row!.id);
  return row!.id;
}
/** THE EXPECTED SET, from the table: the org's ticked sponsors that have a logo, each URL once. The premise that every
 *  seeded row is a live one (active, not archived) is checked beside it, so the set means "the on-stream logos". */
async function expectedLogos(r: Rig): Promise<string[]> {
  const [live] = await pumped(sql<{ all: number; live: number }[]>`
    select count(*)::int as all, count(*) filter (where status = 'active' and archived_at is null)::int as live
      from sponsors where org_id = ${r.auth.orgId}`);
  expect(live!.live, "premise: every seeded sponsor is active and not archived").toBe(live!.all);
  const rows = await pumped(sql<{ logo_path: string }[]>`
    select distinct logo_path from sponsors where org_id = ${r.auth.orgId} and on_stream and logo_path is not null order by logo_path`);
  return rows.map((x) => x.logo_path);
}
/** How many times each URL was asked for. */
const tally = (urls: readonly string[]) => urls.reduce<Record<string, number>>((m, u) => ({ ...m, [u]: (m[u] ?? 0) + 1 }), {});
const once = (urls: readonly string[]) => Object.fromEntries(urls.map((u) => [u, 1]));

async function phoneKeyFor(r: Rig): Promise<string> {
  const { id: codeId } = await sql.begin(async (tx) =>
    insertStreamCode(tx, {
      orgId: r.auth.orgId,
      fixtureId: r.fixtureId,
      code: Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join(""),
      tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"),
      tokEnc: Buffer.from("sealed-in-test"),
      issuedBy: await rigUser(),
    }),
  );
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
  if (!key) throw new Error("rig: the server cannot sign a phone key");
  return key;
}

/** `sponsorCard`: the sponsor card on air as the sport's design draws it (volleyball is on the set design since G5b, which draws a break's
 *  sponsor through its own `SetSponsor`, a child the stage never expands): the card's id read off the frame the core handed the design, and
 *  the design's own element, whose markup holds the shared `SponsorCardView` in its slot. */
interface Page { tree(): ReactElement[]; initial: OverlayLiveData; sponsorCard(): { id: string; element: ReactElement } | null }
/** The phone's page, mounted as its route mounts it: the server render on the phone's door, then the stage on a fake clock. */
async function mountPhone(r: Rig): Promise<Page> {
  const key = await phoneKeyFor(r);
  const initial = JSON.parse(JSON.stringify(await loadOverlayLiveData(r.fixtureId, { relay: true }))) as OverlayLiveData;
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
  const harness = realPathHarness(r.fixtureId);
  harnesses.push(harness);
  const props: OverlayStageProps = {
    fixtureId: r.fixtureId,
    initial,
    realtime: false,
    sportKey: "volleyball",
    sides: [{ id: r.home, name: "Home" }, { id: r.away, name: "Away" }],
    startLabel: null,
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    overlayKey: key,
    host: "phone",
    liveDeps: harness.deps,
  };
  const island = renderIsland<OverlayStageProps>(PhoneOverlayStage, props, expandDesigns);
  islands.push(island);
  await settle(); // the join and its read
  expect(mints, "premise: the real token route granted the channel").toEqual([200]);
  expect(harness.rt.channelStatus(), "premise: the channel joined").toBe("joined");
  expect(reads, "premise: the join read once").toBe(1);
  return {
    tree: () => island.tree(),
    initial,
    sponsorCard: () => {
      const tree = island.tree();
      const onAir = frameOf(tree)?.onAir;
      const element = tree.find((e) => e.type === SetSponsor);
      return onAir?.kind === "sponsor" && element !== undefined ? { id: onAir.card.id, element } : null;
    },
  };
}
/** `sponsors_changed` (the organiser's tick), through the real producer and the fake socket: ONE read. */
async function nudge(r: Rig, why: string): Promise<void> {
  const before = reads;
  await pumped(broadcast([sponsorsMessage(r.fixtureId)], why));
  await settle();
  expect(reads, `premise: the nudge made one read (${why})`).toBe(before + 1);
}

/** P7, this file's OWN oracle: smooth weighted round robin over D9's weights — the rotation's FIRST pick. */
function firstPick(plan: SponsorPlan | null | undefined): string {
  const cards = (plan?.cards ?? []).filter((c) => c.onStream === true);
  const weights = cards.map((c) => SPONSOR_TIER_WEIGHTS[c.tier]);
  expect(cards.length, "premise: the rotation has ticked cards").toBeGreaterThan(0);
  let pick = 0;
  for (let k = 0; k < cards.length; k++) if (weights[k]! > weights[pick]!) pick = k;
  return cards[pick]!.sponsorId;
}

const ROWS = ["PL0", "PL1", "PL2", "PL3", "PL4"] as const;
const ran: string[] = [];

describe.skipIf(!HAS_DB)("R57: the overlay page preloads every on-stream logo, on the real phone path", () => {
  it("PL0 the empty case first: no ticked sponsor (only an unticked one with a logo) → zero requests", async () => {
    const r = await seedRig([{ name: "Unticked Co", tier: "partner", onStream: false, logo: logo("unticked") }]);
    expect(await expectedLogos(r), "the table's on-stream logo set is empty").toEqual([]);
    await mountPhone(r);
    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(requested, "nothing requested").toEqual([]);
    ran.push("PL0");
  });

  it("PL1 at load: four ticked sponsors with logos (two sharing one URL), one ticked without, one unticked with → the requested set equals the table's on-stream set, each URL once, decoded, before any break", async () => {
    const shared = logo("shared");
    const r = await seedRig([
      { name: "Alpha Co", tier: "gold", onStream: true, logo: logo("alpha") },
      { name: "Bravo Co", tier: "silver", onStream: true, logo: shared },
      { name: "Charlie Co", tier: "partner", onStream: true, logo: shared },
      { name: "Delta Co", tier: "partner", onStream: true, logo: logo("delta") },
      { name: "Echo Co", tier: "partner", onStream: true, logo: null },
      { name: "Foxtrot Co", tier: "partner", onStream: false, logo: logo("foxtrot") },
    ]);
    const want = await expectedLogos(r);
    expect(want.length, "premise: the seeded on-stream logo set is not empty (and is deduplicated: 3 of 4)").toBe(3);
    const page = await mountPhone(r);
    expect(page.initial.lastSeq, "premise: no event scored, so no break").toBeNull();
    expect(tally(requested), "each on-stream URL requested exactly once, and nothing else").toEqual(once(want));
    expect(tally(decoded), "each one decoded once").toEqual(once(want));
    ran.push("PL1");
  });

  it("PL2 sponsors_changed adds one: a fifth ticked sponsor with a new logo, then the nudge's read → exactly one new request, for that URL; none of the first requests repeated", async () => {
    const r = await seedRig([
      { name: "Alpha Co", tier: "gold", onStream: true, logo: logo("alpha") },
      { name: "Bravo Co", tier: "partner", onStream: true, logo: logo("bravo") },
    ]);
    const first = await expectedLogos(r);
    await mountPhone(r);
    expect(tally(requested), "premise: the load asked for the first set").toEqual(once(first));
    const fresh = logo("golf");
    await addSponsor(r, { name: "Golf Co", tier: "partner", onStream: true, logo: fresh });
    const after = await expectedLogos(r);
    expect(after.filter((u) => !first.includes(u)), "premise: the table gained exactly the new URL").toEqual([fresh]);
    const before = requested.length;
    await nudge(r, "pl2 sponsors_changed");
    expect(requested.slice(before), "exactly one new request, for the new logo").toEqual([fresh]);
    expect(tally(requested), "no URL asked for twice").toEqual(once(after));
    ran.push("PL2");
  });

  it("PL3 a plan fallback (fellBack plan) between two known reads → no request dropped or repeated", async () => {
    const r = await seedRig([
      { name: "Alpha Co", tier: "gold", onStream: true, logo: logo("alpha") },
      { name: "Bravo Co", tier: "partner", onStream: true, logo: logo("bravo") },
    ]);
    const want = await expectedLogos(r);
    await mountPhone(r);
    expect(tally(requested), "premise: the first known read asked for the set").toEqual(once(want));
    F.plan = true;
    await nudge(r, "pl3 fallback read");
    expect(F.fired, "the plan fault was reached").toEqual(["plan"]);
    expect([lastData().fellBack, lastData().sponsorPlan], "the answer: the plan fell back").toEqual([["plan"], null]);
    expect(tally(requested), "the fallback read asks for nothing").toEqual(once(want));
    await nudge(r, "pl3 known read");
    expect(lastData().fellBack, "premise: the second read is known").toBeUndefined();
    expect(lastData().sponsorPlan, "premise: with its plan").not.toBeNull();
    expect(tally(requested), "the known read after it repeats nothing (nothing was dropped)").toEqual(once(want));
    ran.push("PL3");
  });

  it("PL4 the logo-less and the unticked cards: neither URL nor a placeholder is requested, the logo-less card draws its letter plate on air, and an unticked card the plan still carries (its airing names it) asks for nothing", async () => {
    const r = await seedRig([
      { name: "Ridge Motors", tier: "gold", onStream: true, logo: null },
      { name: "Quay Fisheries", tier: "partner", onStream: true, logo: logo("quay") },
      { name: "Unticked Co", tier: "silver", onStream: false, logo: logo("unticked") },
    ]);
    const want = await expectedLogos(r);
    expect(want, "premise: one on-stream logo, the partner's").toHaveLength(1);
    const page = await mountPhone(r);
    expect(tally(requested), "only the ticked partner's logo; no placeholder, nothing for the unticked").toEqual(once(want));
    const goldId = r.ids.get("Ridge Motors")!;
    expect(firstPick(page.initial.sponsorPlan), "premise: P7's first pick is the logo-less gold card").toBe(goldId);
    const expected_seq = (await pumped(sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${r.fixtureId}`))[0]!.s;
    const started = (await pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq, type: "core.start", payload: {} } as never))) as { seq: number };
    await settle();
    await pumped(scoreEvent(r.auth, r.fixtureId, { expected_seq: started.seq, type: "volleyball.timeout", payload: { by: r.home } } as never));
    await settle();
    let walked = 0;
    while (page.sponsorCard()?.id !== goldId) {
      expect(walked, "premise: the gold card goes on air within 30 s of page time").toBeLessThan(30_000);
      await vi.advanceTimersByTimeAsync(100);
      await settle();
      walked += 100;
      if (walked % 20_000 === 0) await keepPoolOpen();
    }
    const markup = renderToStaticMarkup(page.sponsorCard()!.element);
    expect(markup, "the letter plate").toMatch(/class="ovl-sponsor-mono"[^>]*>R</);
    expect(markup, "no image element").not.toContain("<img");
    expect(tally(requested), "and drawing it asked for nothing").toEqual(once(want));

    // The unticked card the plan still CARRIES: the aired gold sponsor is given a logo and unticked, then the organiser's
    // nudge. The answer serves its card (its airing names it), unticked and with that logo — and the page asks for nothing.
    // (The unticked sponsor seeded above never reaches `plan.cards`, so only this card can witness the hook's own filter.)
    const goldLogo = logo("ridge");
    await pumped(sql`update sponsors set logo_path = ${goldLogo}, on_stream = false where id = ${goldId}`);
    await nudge(r, "pl4 untick");
    const carried = lastData().sponsorPlan?.cards.find((c) => c.sponsorId === goldId);
    expect(carried, "premise: the plan still carries the unticked card, with its logo").toMatchObject({ onStream: false, logoUrl: goldLogo });
    expect(await expectedLogos(r), "premise: the table's on-stream set is unchanged").toEqual(want);
    expect(tally(requested), "nothing requested for the unticked card").toEqual(once(want));
    ran.push("PL4");
  });

  it("the block checked every row, once each (anti-vacuity: zero checked is a failure)", () => {
    expect(ROWS).toHaveLength(5);
    expect([...ran].sort()).toEqual([...ROWS].sort());
  });
});
