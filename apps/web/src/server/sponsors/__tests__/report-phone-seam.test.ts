// Sponsor airtime, web plan T6 — THE PHONE'S CHAIN INTO THE SPONSOR'S REPORT, driven for real (AGENTS.md class 1: a seam is
// proven only through its real producer and consumer). Per sport:
//
//   the page's report     the page's own line builder (`sponsorLine`), as the JSON the report queue posts, through the REAL
//                         airing route (`POST /api/v1/public/fixtures/{id}/overlay/airings`, the phone's overlay key from the
//                         REAL key constructor over the code the REAL `ensureStreamCode` minted and the REAL beat paired)
//   the phone's proofs    the REAL proof route (`POST /api/v1/capture/codes/{code}/sponsor-proofs`, the code's own tok)
//   the figures           the ONE credited view (V566), read by the REAL `sponsorReport` behind a link the REAL
//                         `createReportLink` minted, and by the REAL `sponsorOverview`
//
// Three cards per sport: A's proof has no picture (its capture failed) and 6 s in the video; B's says the card never reached
// the video; C's carries a picture and 5 s in the video. Expected values are T3's rule table worked by hand: A credits
// min(8 s on air, 6 s) and reads "unproven"; B credits 0, reads "not_in_video" and is listed but not counted; C credits
// min(8 s, 5 s) and reads "proven" with its picture signed.
//
// ANOTHER SPORT (TEST-STRATEGY): generic airs its sponsors on the carousel (a scene id, source scene, no break kind);
// cricket on a declared break (a break card's id, its kind read off the engine's `naturalBreaks`). The two shapes are the
// only ones a phone airing can carry (plan D16), and captureRig seats exactly these two sports.
//
// Fakes, each at the narrowest seam: storage (`supabaseAdmin`, an in-memory bucket, so lib/supabase-storage's real helpers
// run) and the limiter's Redis. Sessions are written raw (only the reads are under test, never `decide`).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import sharp from "sharp";

const store = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), signed: 0 }));
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        async upload(path: string, bytes: Uint8Array) {
          store.objects.set(`${bucket}\n${path}`, new Uint8Array(bytes));
          return { data: { path }, error: null };
        },
        async remove(paths: string[]) {
          for (const p of paths) store.objects.delete(`${bucket}\n${p}`);
          return { data: paths.map((name) => ({ name })), error: null };
        },
        // Opaque on purpose: a url carrying no part of the path, so "the path is nowhere in the answer" can be asserted.
        async createSignedUrls(paths: string[]) {
          return {
            data: paths.map((path) => ({ path, error: null, signedUrl: store.objects.has(`${bucket}\n${path}`) ? `https://storage.test/signed/${++store.signed}` : null })),
            error: null,
          };
        },
      }),
    },
  }),
}));

import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorLine } from "@/lib/overlay-compositor";
import { sponsorMomentId } from "@/lib/sponsor-plan";
import { isoDay } from "@/lib/sponsor-report";
import { CAROUSEL_STYLE } from "@/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { POST as AIRINGS } from "@/app/api/v1/public/fixtures/[id]/overlay/airings/route";
import { POST as PROOFS } from "@/app/api/v1/capture/codes/[code]/sponsor-proofs/route";
import { airingFramePath } from "../airings";
import { createReportLink, sponsorOverview, sponsorReport } from "../report";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "report-phone-seam-test-secret";
}
beforeAll(baseEnv);
beforeEach(() => {
  baseEnv();
  store.objects.clear();
  store.signed = 0;
  // Redis at the limiter's seam: every bucket counts, none is ever spent past its limit here.
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => __setRateLimitCounterForTests(null));
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 86_400_000;

/** The card's start or end as the page's own line builder writes it, as the JSON object the report queue posts. */
function wire(line: string): Record<string, unknown> {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  expect([SIGNAL_SPONSOR_START, SIGNAL_SPONSOR_END], "premise: a sponsor line").toContain(signal);
  return { kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) };
}

/** Each sport's one shape of airing (plan D16): its moment ids, the source and the break kind the page writes. */
const SPORTS = [
  {
    sport: "generic" as const,
    card: (n: number) => ({ momentId: `scene:${SPONSOR_CAROUSEL_SCENES[0]!}:${9_000 + n}`, source: "scene" as const, breakKind: null, style: CAROUSEL_STYLE }),
  },
  {
    sport: "cricket" as const,
    card: (n: number) => {
      const kind = builtinModules.find((m) => m.key === "cricket")?.naturalBreaks?.kinds[0]?.kind;
      if (kind === undefined) throw new Error("premise: cricket declares a natural break");
      return { momentId: sponsorMomentId(40 + n, kind), source: "rotation" as const, breakKind: kind, style: "lower_third" as const };
    },
  },
];

describe.skipIf(!HAS_DB)("the phone's airings and proofs, through the real routes, are what the sponsor's report reads", () => {
  it("per sport: a proof with no picture reads unproven, one not in the video is listed and never counted, a pictured one reads proven with a signed url; the Overview agrees (2 sports, counted)", async () => {
    const pic = new Uint8Array(await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 20, g: 40, b: 120 } } }).jpeg({ quality: 70 }).toBuffer());
    let checked = 0;
    for (const { sport, card } of SPORTS) {
      store.objects.clear();
      const r = await captureRig({ sport, credits: 1, connectAfterMs: 3_600_000 });
      const { codeId, pairingId } = await r.pair(phoneId(`seam-${sport}`));
      const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
      expect(key, "premise: AUTH_SECRET is set").not.toBeNull();
      const now = new Date();
      const [session] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                             entitlement_via_override, pairing_id, live_at)
        select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
               f.division_id, true, ${pairingId}, ${new Date(now.getTime() - 30 * MIN)}
          from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
        returning id`;
      const sid = session!.id;
      const [sp] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier, on_stream) values (${r.auth.orgId}, 'Harbourside Timber', 'partner', true) returning id`;

      // THE PAGE: three cards, each 8 s on air, two minutes apart, all inside the broadcast and in the past.
      const cards = [0, 1, 2].map((n) => ({ ...card(n), start: new Date(now.getTime() - (6 - 2 * n) * MIN) }));
      const items = cards.flatMap((c) => [
        wire(sponsorLine("start", { momentId: c.momentId, cardId: sp!.id, style: c.style, source: c.source, breakKind: c.breakKind, at: c.start.toISOString() })),
        wire(sponsorLine("end", { momentId: c.momentId, at: new Date(c.start.getTime() + 8 * SEC).toISOString(), cutShort: false })),
      ]);
      const aired = await AIRINGS(
        new Request(`http://app.test/api/v1/public/fixtures/${r.fixtureId}/overlay/airings`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ items }) }),
        { params: Promise.resolve({ id: r.fixtureId }) },
      );
      expect(aired.status, sport).toBe(200);
      expect(await aired.json(), `${sport}: every start and end written`).toEqual({ written: 6, refused: 0, why: [] });

      // THE PHONE: one proof per card, through the proof route with the code's own tok.
      const proofs = [
        { inVideoMs: 6 * SEC, image: null },
        { inVideoMs: 0, image: null },
        { inVideoMs: 5 * SEC, image: Buffer.from(pic).toString("base64") },
      ];
      for (const [i, p] of proofs.entries()) {
        const res = await PROOFS(
          new Request(`https://test.local/api/v1/capture/codes/${r.code}/sponsor-proofs`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${r.tok}`, "x-forwarded-for": "203.0.113.9" },
            body: JSON.stringify({ sid, momentId: cards[i]!.momentId, capturedAt: new Date().toISOString(), inVideoAtCapture: p.inVideoMs > 0, onAirMs: 8 * SEC, ...p }),
          }),
          { params: Promise.resolve({ code: r.code }) },
        );
        expect([res.status, await res.json()], `${sport} proof ${i}`).toEqual([201, { result: "stored" }]);
      }
      const path = airingFramePath(r.auth.orgId, sid, cards[2]!.momentId);
      expect([...store.objects.keys()].map((k) => k.split("\n")[1]), `${sport}: one picture stored, C's`).toEqual([path]);

      // THE SPONSOR'S REPORT, behind a real link over the days around today.
      const link = await createReportLink(r.auth, r.auth.orgId, {
        sponsorId: sp!.id, competitionId: null, from: isoDay(new Date(now.getTime() - DAY)), to: isoDay(new Date(now.getTime() + DAY)),
      });
      const report = await sponsorReport(link.url.split("/").at(-1)!, new Date());
      expect(report, `${sport}: the link opens`).not.toBeNull();
      expect({ timesShown: report!.timesShown, onScreenMs: report!.onScreenMs, showingsTotal: report!.showingsTotal }, `${sport}: A and C count, 6 + 5 s; B is listed only`).toEqual({
        timesShown: 2, onScreenMs: 11 * SEC, showingsTotal: 3,
      });
      const byMoment = (i: number) => report!.showings.find((s) => s.startedAt === cards[i]!.start.toISOString())!;
      expect([0, 1, 2].map((i) => [byMoment(i).verdict, byMoment(i).onScreenMs]), sport).toEqual([
        ["unproven", 6 * SEC],
        ["not_in_video", 0],
        ["proven", 5 * SEC],
      ]);
      expect([byMoment(0).frameUrl, byMoment(1).frameUrl], `${sport}: no picture, the placeholder`).toEqual([null, null]);
      expect(byMoment(2).frameUrl, `${sport}: the proof's picture, signed`).toMatch(/^https:\/\/storage\.test\/signed\/\d+$/);
      for (const s of report!.showings) expect([s.source, s.breakKind], sport).toEqual([cards[0]!.source, cards[0]!.breakKind]);
      expect(JSON.stringify(report), `${sport}: the path is nowhere in the answer`).not.toContain(path);

      // THE ORGANISER'S OVERVIEW reads the same counted figure.
      const overview = await sponsorOverview(r.auth, r.auth.orgId, { kind: "last_30_days" }, new Date());
      expect(overview.find((o) => o.sponsorId === sp!.id), sport).toMatchObject({ timesShown: 2, onScreenMs: 11 * SEC });
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
    expect(checked).toBe(2);
  });
});
