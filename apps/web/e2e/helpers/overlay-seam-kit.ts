// The cricket overlay SEAM kit (per-sport overlay PR 2, T9): what `walkthrough/cricket-overlay-seam*.spec.ts` share. NOT a spec
// (a spec file cannot be imported from another without registering its tests twice).
//
// The seam under proof: a ball the scorer's API appends reaches the strip, the over card and the sponsor card of a SERVED page,
// and what the page airs reaches `sponsor_assignments` / `sponsor_airings`. Four things this kit gives the specs:
//   1. THE ENGINE'S OWN FOLD, node-side (`foldCricketTotals`): `deriveCricketScorecard` over the fixture's `score_events`, the
//      lineups and the fixture's frozen cfg - the number the strip must show, never typed and never read off the page under test.
//   2. THE PAGE'S RECORDER (`installSeamRecorder`): one init script that keeps, on the page's own `performance.now()` clock, every
//      frame (rAF) and every DOM mutation's view of "which cards are on screen" - so a card pair that is never on screen together
//      is proven by a COUNT of frames observed, never by a lucky sample.
//   3. THE CLOCK (`seamClock`): every wait derived from the constants that set its pace (AGENTS.md class 20), the host's delay
//      included, so moving a constant moves its budget.
//   4. THE SEED: a cricket rig whose sponsors are ticked at the tiers a test names, the dial on Busy, the match code minted, and -
//      where a test wants proof-of-display from the phone - a paired passthrough session `live` since half an hour.
import { createHmac } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { cricket, deriveCricketScorecard } from "@seazn/engine/sports/cricket";
import type { EventEnvelope, LineupPair } from "@seazn/engine/core";
import { apiJson, withDb } from "../helpers";
import { fakeCapturePhone, newPhoneRequest, QR_KEYS, type CaptureQr } from "./fake-capture-phone";
import { PUSH_STEP_MS, seedCricketOverlayFreshOver, sendEvent, type OverlayRig } from "../overlay-kit";
import { DRAIN_MS } from "../../src/components/overlay/core/use-presentation-delay";
import { OVERLAY_MOMENT_FOLD_MS, OVERLAY_MOMENT_HOLD_MS, OVERLAY_TOSS_HOLD_MS } from "../../src/components/overlay/moment-timing";
import { BATTER_CARD_HOLD_MS, OVER_CARD_HOLD_MS } from "../../src/lib/overlay-end-of-over";
import { OVERLAY_KEY_PARAM } from "../../src/lib/realtime-purpose";
import { SPONSOR_COOLDOWN_MS, SPONSOR_HOLD_MS_BY_SIZE, type BreakSize } from "../../src/lib/sponsor-plan";
import type { SponsorTier } from "../../src/lib/sponsor-tiers";
import { overlayDelayDefaultMs } from "../../src/server/relay/config";

const MIN = 60_000;

// ---------------------------------------------------------------------------------------------------------------------
// THE CLOCK. One place where the seam's waits are sums of declared constants.
// ---------------------------------------------------------------------------------------------------------------------
/** What a host's presentation does to the timeline: the phone and the browser present at once, the compositor (dormant path)
 *  is delayed by the session's copy of `overlayDelayDefaultMs(false)` and drained on a FIXED tick (`DRAIN_MS`), so a change
 *  is presented in [delay, delay + DRAIN_MS). */
export function hostLag(host: "phone" | "browser" | "compositor"): { delayMs: number; drainMs: number } {
  return host === "compositor" ? { delayMs: overlayDelayDefaultMs(false), drainMs: DRAIN_MS } : { delayMs: 0, drainMs: 0 };
}

/** The slab's whole life on air: fold in, hold, fold out (`OVERLAY_MOMENT_*`). The wicket and four slabs. */
export const SLAB_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + OVERLAY_MOMENT_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
/** The over card's whole life on air: fold in, its hold, fold out. */
export const OVER_CARD_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + OVER_CARD_HOLD_MS + OVERLAY_MOMENT_FOLD_MS;
/** A minor break's sponsor card: an over's end is the cricket module's MINOR `over_end` (asserted by the specs against the
 *  engine's own declaration), so its hold is the minor's. */
export const MINOR_CARD_LIFE_MS = OVERLAY_MOMENT_FOLD_MS + SPONSOR_HOLD_MS_BY_SIZE.minor + OVERLAY_MOMENT_FOLD_MS;
/** A pushed change reaches a page within one keepalive (`PUSH_STEP_MS`, T2's one budget): the worst case. The MEASURED push lag
 *  of a run (`measuredLag`) is what the sharp assertions use; this is only the ceiling that names a push as broken. */
export const PUSH_CEILING_MS = PUSH_STEP_MS;
/** One organiser write through the API (a sponsor's create or tick, the dial, the code mint, one ball). */
export const WRITE_MS = 5_000;
/** The seed of a rig and the browser before the first ball (stream-overlay.spec.ts's sponsor describe's own allowance). */
export const SEED_MS = 180_000;
/** Past the sponsor cooldown by a margin, so the next break is past it on the SERVER's clock too. */
export const COOLDOWN_PAST_MS = SPONSOR_COOLDOWN_MS + 2_000;
/** The rig's toss opener is the queue's first moment: at most one whole showing ahead of the first over's cards. */
export const TOSS_CYCLE_MS = OVERLAY_MOMENT_FOLD_MS * 2 + OVERLAY_TOSS_HOLD_MS;
/** What can stand in the queue ahead of an over card: the toss opener, or a wicket's slab and then its incoming batter's card. */
export const QUEUE_AHEAD_MS = Math.max(TOSS_CYCLE_MS, SLAB_LIFE_MS + 2 * OVERLAY_MOMENT_FOLD_MS + BATTER_CARD_HOLD_MS);
/** From the ball that closes an over to its sponsor card's hold: the push, whatever stands ahead in the queue, the over card's whole
 *  life, the card's fold in. */
export function overToSponsorHoldMs(host: "phone" | "browser" | "compositor"): number {
  const { delayMs, drainMs } = hostLag(host);
  return PUSH_CEILING_MS + delayMs + drainMs + QUEUE_AHEAD_MS + OVER_CARD_LIFE_MS + OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
}
/** Everything a sponsor card does to the screen after it holds, and the rest of the queue behind it: its hold is its break's SIZE's
 *  (`SPONSOR_HOLD_MS_BY_SIZE`, the engine's declared `naturalBreaks` size picks it), never one size for every break. A MAJOR break's
 *  card (a half, a period's or a game's or a set's end) holds longer than a minor's, so a wait sized for a minor one times out on it. */
export function sponsorLeaveMs(size: BreakSize): number {
  return SPONSOR_HOLD_MS_BY_SIZE[size] + 2 * OVERLAY_MOMENT_FOLD_MS + WRITE_MS;
}
/** `sponsorLeaveMs` of a MINOR break: cricket's over's end, a goal's. A major break's is `sponsorLeaveMs("major")`. */
export const SPONSOR_LEAVE_MS = sponsorLeaveMs("minor");
/** The recorder's own resolution plus the API round trip a test pays between "I saw it" and "the void is appended". */
export const DETECT_SLACK_MS = 1_000;
/** The undo's pull on a host: the void's push, the host's delay and its drain, one fold out. A moment pulled later than this
 *  after the void was SENT was not pulled by the void. `lagMs` is the run's MEASURED push lag. */
export function undoPullMs(host: "phone" | "browser" | "compositor", lagMs: number): number {
  const { delayMs, drainMs } = hostLag(host);
  return lagMs + delayMs + drainMs + OVERLAY_MOMENT_FOLD_MS + DETECT_SLACK_MS;
}

// ---------------------------------------------------------------------------------------------------------------------
// THE ENGINE'S FOLD, node-side.
// ---------------------------------------------------------------------------------------------------------------------
export interface CricketTotals {
  runs: number;
  wickets: number;
  /** The engine's own overs text ("1.0", "0.4"). */
  overs: string;
  legalBalls: number;
  /** How many innings the scorecard holds. */
  innings: number;
}

/** `deriveCricketScorecard` over the fixture's ledger, voids included (the kernel resolves them: `scorecard.d.ts`), the fixture's
 *  lineups and the cfg it was SCORED under (`fixtures.config_snapshot`, V347). A fixture with no snapshot has not been scored:
 *  a premise failure by name, never a default cfg (a fold under a guessed cfg would be the page's number under test restated). */
export async function foldCricketTotals(fixtureId: string): Promise<CricketTotals> {
  const loaded = await withDb(async (sql) => {
    const [fx] = await sql<{ config_snapshot: unknown; home: string | null; away: string | null }[]>`
      select config_snapshot, home_entrant_id as home, away_entrant_id as away from fixtures where id = ${fixtureId}`;
    const events = await sql<
      { id: string; seq: number; type: string; payload: unknown; recorded_at: Date; recorded_by: string | null; voids_event_id: string | null }[]
    >`select id, seq, type, payload, recorded_at, recorded_by, voids_event_id from score_events where fixture_id = ${fixtureId} order by seq`;
    const lineups = await sql<{ entrant_id: string; person_id: string; slot: "starting" | "bench"; position_key: string | null; order_no: number | null }[]>`
      select l.entrant_id, l.person_id, l.slot, l.position_key, l.order_no
        from lineups l where l.fixture_id = ${fixtureId} order by l.order_no nulls last, l.person_id`;
    return { fx, events, lineups };
  });
  expect(loaded.fx, `premise: fixture ${fixtureId} exists`).toBeTruthy();
  expect(loaded.fx!.config_snapshot, "premise: the fixture has been scored, so it holds the cfg it was scored under (V347)").toBeTruthy();
  expect(loaded.fx!.home && loaded.fx!.away, "premise: both entrants are seated").toBeTruthy();
  const cfg = cricket.configSchema.parse(loaded.fx!.config_snapshot);
  const side = (entrantId: string) => ({
    entrantId,
    slots: loaded.lineups
      .filter((r) => r.entrant_id === entrantId)
      .map((r, i) => ({
        personId: r.person_id,
        slot: r.slot,
        orderNo: r.order_no ?? i + 1,
        ...(r.position_key !== null ? { positionKey: r.position_key } : {}),
      })),
  });
  const pair: LineupPair = { home: side(loaded.fx!.home!), away: side(loaded.fx!.away!) };
  const events: EventEnvelope[] = loaded.events.map((r) => ({
    id: r.id,
    fixtureId,
    seq: r.seq,
    type: r.type,
    payload: r.payload,
    recordedAt: r.recorded_at.toISOString(),
    recordedBy: r.recorded_by,
    ...(r.voids_event_id ? { voids: r.voids_event_id } : {}),
  }));
  const card = deriveCricketScorecard({ events, cfg, lineups: pair });
  const last = card.innings.at(-1);
  expect(last, "premise: the scorecard holds an innings (the toss and start are on the ledger)").toBeTruthy();
  return { runs: last!.total.runs, wickets: last!.total.wickets, overs: last!.total.overs, legalBalls: last!.total.legalBalls, innings: card.innings.length };
}

/** The strip's text, as the page draws it: "runs-wickets" and the overs EXACTLY as written ("1.0" for a whole over, "1.2" for a
 *  part one), compared against the engine's scorecard `total.overs` with no loosening: a strip that writes a whole over bare
 *  ("1") fails here (the defect the first CI run found, owned by `designs/cricket/__tests__/cricket-strip-whole-overs.test.tsx`). */
export async function stripOf(page: Page): Promise<{ score: string | null; overs: string | null }> {
  const read = async (id: string): Promise<string | null> => {
    const el = page.getByTestId(id);
    return (await el.count()) === 0 ? null : ((await el.first().textContent()) ?? "").trim();
  };
  const score = await read("cricket-score");
  const overs = await read("cricket-overs");
  // "1.0 OV" -> "1.0": the overs word is the strip's own `<small>`.
  return { score, overs: overs === null ? null : (overs.split(/\s+/)[0] ?? null) };
}

/** The expected strip for a fold: what `foldCricketTotals` says (the engine's scorecard), in the strip's two spellings. */
export const stripFor = (t: CricketTotals): { score: string; overs: string } => ({ score: `${t.runs}-${t.wickets}`, overs: t.overs });

// ---------------------------------------------------------------------------------------------------------------------
// THE PAGE'S RECORDER.
// ---------------------------------------------------------------------------------------------------------------------
export interface SeamRecord {
  /** One entry per rAF frame: is each card on screen. */
  frames: number;
  /** Frames (rAF) that held the over card, and that held a sponsor card - the POSITIVE pair of the co-presence count below: a
   *  zero co-presence next to a zero here would prove nothing. */
  overCardFrames: number;
  sponsorCardFrames: number;
  /** Frames (rAF) and mutation callbacks that saw the over card and a sponsor card together. */
  coPresentFrames: number;
  coPresentMutations: number;
  /** The root's on-air id and phase, a new entry each time either changes (`""` = nothing on air). */
  onair: { t: number; id: string; phase: string }[];
  /** Every sponsor card's look and phase, a new entry each time it changes. */
  sponsor: { t: number; style: string | null; tier: string | null; phase: string | null; present: boolean }[];
  /** `document.title`, a new entry each time it changes. */
  titles: { t: number; title: string }[];
  /** The strip, a new entry each time it changes. */
  strip: { t: number; score: string | null; overs: string | null }[];
  /** `ovl-root`'s `data-transport`, the last seen. */
  transport: string | null;
}

/** The in-page recorder. Serialised by `addInitScript`: self-contained, runs before any of the app's code. */
export function installSeamRecorder(): void {
  const rec: SeamRecord = {
    frames: 0,
    overCardFrames: 0,
    sponsorCardFrames: 0,
    coPresentFrames: 0,
    coPresentMutations: 0,
    onair: [],
    sponsor: [],
    titles: [],
    strip: [],
    transport: null,
  };
  (window as unknown as { __seam: SeamRecord }).__seam = rec;
  const q = (sel: string): Element | null => document.querySelector(sel);
  const text = (sel: string): string | null => {
    const el = q(sel);
    return el === null ? null : (el.textContent ?? "").trim();
  };
  const note = () => {
    const t = performance.now();
    const root = q('[data-testid="ovl-root"]');
    if (root !== null) rec.transport = root.getAttribute("data-transport");
    const id = root?.getAttribute("data-onair") ?? "";
    const phase = root?.getAttribute("data-onair-phase") ?? "";
    const lastAir = rec.onair.at(-1);
    if (lastAir === undefined || lastAir.id !== id || lastAir.phase !== phase) rec.onair.push({ t, id, phase });

    const card = q('[data-testid="ovl-sponsor-card"]');
    const sp = { t, present: card !== null, style: card?.getAttribute("data-style") ?? null, tier: card?.getAttribute("data-tier") ?? null, phase: card?.getAttribute("data-phase") ?? null };
    const lastSp = rec.sponsor.at(-1);
    if (lastSp === undefined || lastSp.present !== sp.present || lastSp.style !== sp.style || lastSp.tier !== sp.tier || lastSp.phase !== sp.phase) rec.sponsor.push(sp);

    const title = document.title;
    if (title !== "" && rec.titles.at(-1)?.title !== title) rec.titles.push({ t, title });

    const score = text('[data-testid="cricket-score"]');
    const overs = text('[data-testid="cricket-overs"]');
    const lastStrip = rec.strip.at(-1);
    if (lastStrip === undefined || lastStrip.score !== score || lastStrip.overs !== overs) rec.strip.push({ t, score, overs });
    return { overCard: q('[data-testid="cricket-over-card"]') !== null, sponsorCard: card !== null };
  };
  new MutationObserver(() => {
    const seen = note();
    if (seen.overCard && seen.sponsorCard) rec.coPresentMutations++;
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const frame = () => {
    rec.frames++;
    const seen = note();
    if (seen.overCard) rec.overCardFrames++;
    if (seen.sponsorCard) rec.sponsorCardFrames++;
    if (seen.overCard && seen.sponsorCard) rec.coPresentFrames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  note();
}

export const pullSeam = (page: Page): Promise<SeamRecord> => page.evaluate(() => (window as unknown as { __seam: SeamRecord }).__seam);

/** How long an id was on air, from the recorder: first entry carrying it to the first entry after that does not. null = never. */
export function airLife(rec: SeamRecord, match: (id: string) => boolean): { id: string; firstAt: number; lastAt: number; ms: number; phases: string[] }[] {
  const out: { id: string; firstAt: number; lastAt: number; ms: number; phases: string[] }[] = [];
  for (let i = 0; i < rec.onair.length; i++) {
    const e = rec.onair[i]!;
    if (!match(e.id)) continue;
    const open = out.find((o) => o.id === e.id && o.lastAt === Number.POSITIVE_INFINITY);
    if (open === undefined) out.push({ id: e.id, firstAt: e.t, lastAt: Number.POSITIVE_INFINITY, ms: 0, phases: [e.phase] });
    else open.phases.push(e.phase);
    const next = rec.onair[i + 1];
    if (next === undefined || next.id !== e.id) {
      const cur = out.find((o) => o.id === e.id && o.lastAt === Number.POSITIVE_INFINITY)!;
      cur.lastAt = next === undefined ? e.t : next.t;
      cur.ms = cur.lastAt - cur.firstAt;
    }
  }
  return out;
}

export const isOverCardId = (id: string): boolean => /:endOfOver$/.test(id);
export const isSponsorCardId = (id: string): boolean => /:sponsor\.over_end$/.test(id);

// A wicket's, four's or six's slab on the page: `${seq}:ball`, then `${seq}:ball.bis` - NEVER `:wicket` (R58; the ids and why are in
// `overlay-slab-ids.ts`, which a vitest pins against the real `momentsFor`). A test names a slab by the LEDGER SEQ of its event.
export { BALL_SLOT, SLAB_FIRST_BEAT_ID, isSlabIdOf, slabIdOf, slabSecondBeatIdOf } from "./overlay-slab-ids";

/** The ledger seq of an event the scorer's API answered an id for. A seq is the ledger's position: a void never returns it and a redo
 *  never reuses it, so the re-recorded ball has a LARGER one. */
export async function seqOfEvent(fixtureId: string, eventId: string): Promise<number> {
  const rows = await withDb((sql) => sql<{ seq: number | string }[]>`select seq from score_events where fixture_id = ${fixtureId} and id = ${eventId}`);
  expect(rows, `premise: the ledger holds event ${eventId} of fixture ${fixtureId}`).toHaveLength(1);
  const seq = Number(rows[0]!.seq);
  expect(Number.isInteger(seq) && seq > 0, `premise: event ${eventId} has a positive integer seq (${rows[0]!.seq})`).toBe(true);
  return seq;
}

// ---------------------------------------------------------------------------------------------------------------------
// THE SEED.
// ---------------------------------------------------------------------------------------------------------------------
export interface SeamPeople {
  striker: string;
  nonStriker: string;
  incoming: string;
  bowlerA: string;
  bowlerB: string;
}

export interface SeamSponsor {
  id: string;
  tier: SponsorTier;
  name: string;
}

export interface SeamRig {
  rig: OverlayRig;
  people: SeamPeople;
  ownerUserId: string;
  /** The owner's request context: every write goes through it (the bare `request` fixture would act as the shared Pro org). */
  ownerRequest: APIRequestContext;
  /** Sponsors ticked on the stream, by the tiers the caller asked for. */
  sponsors: SeamSponsor[];
}

/** A rostered T20 fixture at toss + start (`seedCricketOverlayFreshOver`), the people a wicket and a second over need, then the
 *  sponsors (each created OFF the stream, then ticked - an untick applies only to breaks not yet assigned), the dial on Busy, and
 *  the match code minted. Every call writes its own fresh Pro org, so the specs are independent. */
export async function seedSeamRig(page: Page, tiers: readonly SponsorTier[], label: string): Promise<SeamRig> {
  const fresh = await seedCricketOverlayFreshOver(page);
  const rig = fresh.rig;
  const people = await withDb(async (sql) => {
    const named = async (entrant: string, like: string): Promise<string> => {
      const [r] = await sql<{ id: string }[]>`
        select p.id from persons p join entrant_members em on em.person_id = p.id
         where em.entrant_id = ${entrant} and p.full_name like ${like} order by p.id limit 1`;
      if (r === undefined) throw new Error(`seam seed: no person like "${like}" on entrant ${entrant}`);
      return r.id;
    };
    return {
      incoming: await named(rig.homeEntrantId, "EOO Bat 3 %"),
      // Law 17.6: a bowler never bowls two overs running - the second over's is another of the fielding side.
      bowlerB: await named(rig.awayEntrantId, "EOO Bowl 10 %"),
    };
  });
  const [owner] = await withDb((sql) => sql<{ user_id: string }[]>`select user_id from org_members where org_id = ${rig.orgId} and role = 'owner' limit 1`);
  expect(owner, "premise: the rig's org has an owner").toBeTruthy();
  const sponsorsUrl = `/api/v1/orgs/${rig.orgId}/sponsors`;
  const sponsors: SeamSponsor[] = [];
  for (const tier of tiers) {
    const name = `Seam ${label} ${tier} ${rig.fixtureId.slice(0, 6)}`;
    const made = await apiJson<{ id: string; on_stream: boolean }>(page.request, sponsorsUrl, "POST", { name, tier });
    expect(made.status, `create ${name}: ${JSON.stringify(made.error)}`).toBe(201);
    const ticked = await apiJson<{ on_stream: boolean }>(page.request, `${sponsorsUrl}/${made.data!.id}`, "PATCH", { on_stream: true });
    expect(ticked.data?.on_stream, `tick ${name}`).toBe(true);
    sponsors.push({ id: made.data!.id, tier, name });
  }
  const dial = await apiJson(page.request, `/api/v1/orgs/${rig.orgId}/sponsor-stream-settings`, "PUT", { competitionId: null, enabled: true, frequency: "busy" });
  expect(dial.status, "the dial to Busy").toBe(200);
  const minted = await apiJson(page.request, `/api/v1/fixtures/${rig.fixtureId}/stream-code`, "POST");
  expect(minted.status, `the match code is minted: ${JSON.stringify(minted.error)}`).toBe(200);
  return {
    rig,
    people: { striker: fresh.striker, nonStriker: fresh.nonStriker, incoming: people.incoming, bowlerA: fresh.bowler, bowlerB: people.bowlerB },
    ownerUserId: owner!.user_id,
    ownerRequest: page.request,
    sponsors,
  };
}

/** The phone's overlay key for the fixture's ACTIVE match code: HMAC-SHA256(AUTH_SECRET, `overlay-phone:code:<code id>`), its first
 *  16 bytes as base64url (sponsor-logo-preload.spec.ts's recipe: the server's derivation is `server-only`). A derivation that
 *  drifted from the server's is a refused page (no `ovl-root`), never a pass. */
export async function phoneKeyOf(fixtureId: string): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET must be set for the phone's overlay key (the server and this runner share it)");
  const [code] = await withDb((sql) => sql<{ id: string }[]>`select id from fixture_stream_codes where fixture_id = ${fixtureId} and ended_at is null`);
  expect(code, "premise: the fixture holds an active match code").toBeTruthy();
  return createHmac("sha256", secret).update(`overlay-phone:code:${code!.id}`).digest().subarray(0, 16).toString("base64url");
}

export const phoneOverlayPath = (fixtureId: string, key: string): string =>
  `/overlay/fixtures/${fixtureId}?host=phone&${OVERLAY_KEY_PARAM}=${encodeURIComponent(key)}`;

/** The phone's session: the organiser's QR, a real claim through the beat route, the page's key off the descriptor's `overlayUrl`,
 *  and a PASSTHROUGH session SQL-seeded `live` for half an hour through the claim's pairing (a session going live needs a phone
 *  publishing to the fake ingest's pool; its rules are proved in vitest - sponsor-airtime-emitter.spec.ts does the same). */
export async function pairedPhoneSession(page: Page, s: Pick<SeamRig, "rig" | "ownerUserId">): Promise<{ sid: string; key: string; code: string }> {
  const origin = new URL(page.url()).origin;
  const minted = await apiJson<{ qr: CaptureQr }>(page.request, `/api/v1/fixtures/${s.rig.fixtureId}/stream-code`, "POST");
  expect(minted.status, JSON.stringify(minted.error)).toBe(200);
  const q = minted.data!.qr;
  const phoneRequest = await newPhoneRequest(origin);
  const phone = await fakeCapturePhone(page, phoneRequest, { qrText: JSON.stringify(Object.fromEntries(QR_KEYS.map((k) => [k, q[k]]))) });
  const claimed = await phone.claim("new");
  expect(claimed.status, `the claim beat: ${JSON.stringify(claimed.refusal)}`).toBe(200);
  const descriptor = await phone.get();
  expect(descriptor.status, JSON.stringify(descriptor.refusal)).toBe(200);
  expect(descriptor.ok!.scoreSource, "premise: a phone session's phone draws the overlay").toBe("phone");
  const overlayUrl = new URL(descriptor.ok!.overlayUrl!);
  expect(overlayUrl.searchParams.get("host")).toBe("phone");
  const key = overlayUrl.searchParams.get(OVERLAY_KEY_PARAM);
  expect(key, "the page's key rides its url").toBeTruthy();
  const [db] = await withDb((sql) => sql<{ now: Date }[]>`select now() as now`);
  const sid = await withDb(async (sql) => {
    const [pairing] = await sql<{ id: string }[]>`
      select p.id from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id
       where c.code = ${q.code} and p.phone = ${phone.id} order by p.claimed_at desc limit 1`;
    expect(pairing, "premise: the claim wrote the pairing").toBeTruthy();
    const [target] = await sql<{ id: string }[]>`
      insert into org_stream_targets (org_id, kind, label, rtmp_enc)
      values (${s.rig.orgId}, 'youtube', ${"Seam " + s.rig.fixtureId.slice(0, 6)}, ${Buffer.from("not-a-real-envelope")}) returning id`;
    const [row] = await sql<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id,
                                           division_id, entitlement_via_override, pairing_id, live_at)
      select f.id, ${s.rig.orgId}, 'passthrough', 'live', ${target!.id}, ${s.ownerUserId}, d.sport_key, d.competition_id, f.division_id,
             true, ${pairing!.id}, ${new Date(db!.now.getTime() - 30 * MIN)}
        from fixtures f join divisions d on d.id = f.division_id where f.id = ${s.rig.fixtureId}
      returning id`;
    return row!.id;
  });
  return { sid, key: key!, code: q.code };
}

/** The broadcast ends: a shared server must not keep a live session. */
export async function endPairedSession(sid: string | null): Promise<void> {
  if (sid === null) return;
  await withDb((sql) => sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where id = ${sid}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// THE SCORING.
// ---------------------------------------------------------------------------------------------------------------------
export interface BallSpec {
  /** Bat runs; 0 = a dot. */
  bat: number;
  boundary?: 4 | 6;
  /** The wicket's dismissed batter and the batter in. */
  wicket?: { out: string; incoming: string };
}

/** One ball through the scorer's API (`POST /events`, retrying the optimistic-concurrency 409). Answers the event's id. */
export async function bowlBall(
  request: APIRequestContext,
  fixtureId: string,
  at: { over: number; ballInOver: number; striker: string; nonStriker: string; bowler: string },
  spec: BallSpec,
): Promise<string> {
  return sendEvent(request, fixtureId, "cricket.ball", {
    over: at.over,
    ballInOver: at.ballInOver,
    striker: at.striker,
    nonStriker: at.nonStriker,
    bowler: at.bowler,
    runs: { bat: spec.bat },
    ...(spec.boundary !== undefined ? { boundary: spec.boundary } : {}),
    ...(spec.wicket !== undefined ? { wicket: { kind: "bowled", out: spec.wicket.out, bowlerCredited: true, incoming: spec.wicket.incoming } } : {}),
  });
}

/** Over `over` (0-based), ball by ball through the scorer's API, the striker and non-striker fixed (no odd runs, so no change of
 *  ends inside the over) unless a wicket seats `incoming`. `after` runs between balls (the strip check). Answers the event ids. */
export async function bowlOver(
  request: APIRequestContext,
  fixtureId: string,
  over: number,
  ends: { striker: string; nonStriker: string; bowler: string },
  balls: readonly BallSpec[],
  after?: (ballInOver: number, eventId: string) => Promise<void>,
): Promise<string[]> {
  expect(balls.length, "an over is six legal balls (T20's ballsPerOver)").toBe(6);
  let striker = ends.striker;
  const ids: string[] = [];
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i]!;
    const id = await bowlBall(request, fixtureId, { over, ballInOver: i + 1, striker, nonStriker: ends.nonStriker, bowler: ends.bowler }, b);
    ids.push(id);
    if (b.wicket !== undefined) striker = b.wicket.incoming;
    if (after !== undefined) await after(i + 1, id);
  }
  return ids;
}

/** Take an event back exactly as the pad's Undo does: a `core.void` naming it. */
export async function voidEvent(request: APIRequestContext, fixtureId: string, eventId: string): Promise<void> {
  await sendEvent(request, fixtureId, "core.void", { event_id: eventId });
}

/** A dot over: six balls, no runs. */
export const DOT_OVER: readonly BallSpec[] = [{ bat: 0 }, { bat: 0 }, { bat: 0 }, { bat: 0 }, { bat: 0 }, { bat: 0 }];
/** An over with a boundary and two runs (no odd runs: the ends do not change). */
export const BOUNDARY_OVER: readonly BallSpec[] = [{ bat: 0 }, { bat: 4, boundary: 4 }, { bat: 2 }, { bat: 0 }, { bat: 0 }, { bat: 0 }];

/** Poll until the page's strip equals the engine's fold of the ledger as it stands NOW. Counts what it compared. */
export async function expectStripEqualsFold(page: Page, fixtureId: string, what: string, timeoutMs: number): Promise<CricketTotals> {
  let expected = stripFor(await foldCricketTotals(fixtureId));
  await expect
    .poll(
      async () => {
        expected = stripFor(await foldCricketTotals(fixtureId));
        return stripOf(page);
      },
      { message: `${what}: the strip equals deriveCricketScorecard folded node-side from score_events`, timeout: timeoutMs, intervals: [250] },
    )
    .toEqual(expected);
  return foldCricketTotals(fixtureId);
}

/** SPONSOR rows for a fixture's moment, and the airings the writers wrote for a session. */
export async function assignmentsFor(fixtureId: string, momentLike = "%:sponsor.over_end"): Promise<{ moment_id: string; style: string; sponsor_id: string | null; source: string; break_kind: string }[]> {
  return withDb((sql) => sql<{ moment_id: string; style: string; sponsor_id: string | null; source: string; break_kind: string }[]>`
    select moment_id, style, sponsor_id, source, break_kind from sponsor_assignments
     where fixture_id = ${fixtureId} and moment_id like ${momentLike} order by seq`);
}

export interface AiringRow {
  moment_id: string;
  writer: string;
  style: string | null;
  sponsor_id: string | null;
  ended_at: Date | null;
  cut_short: boolean;
}

export async function airingsFor(fixtureId: string): Promise<AiringRow[]> {
  return withDb((sql) => sql<AiringRow[]>`
    select moment_id, writer, style, sponsor_id, ended_at, cut_short from sponsor_airings
     where fixture_id = ${fixtureId} order by started_at, moment_id`);
}
