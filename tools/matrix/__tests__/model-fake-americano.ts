// W7a app PR B, Task 12: the americano / mexicano twin the state model runs against offline (the model's own driver double, as
// model-fake-double-elim.ts is for the double elimination). It plays the PRODUCT's observable rules over the ENGINE's own draws
// (`generateAmericano`, `redrawAmericano`, `drawMexicanoRound`, `rankAmericano`, `timeCallAdmitted`), never the model's expectations:
// a late add after Start needs exactly one person (422 AMERICANO_LATE_ENTRY_NEEDS_PERSON) and redraws an americano's unstarted rounds, a mexicano
// takes the joiner at its next draw; a withdrawal draws the rest again without the leaver and turns their unstarted court into a no-show; a Time
// is offered only on a timed session's match in play and refused by name (TIME_CALLED_NOT_OFFERED) otherwise or after one.
//
// WHERE THE PRODUCT'S OWN PURE FUNCTIONS CAN BE IMPORTED (tools/matrix cannot resolve the app's `@/` alias, so only the modules with relative
// imports), the fake CALLS them: the table, the byes, the credits (B10), the baseline mapping and the draw rows are `americanoStandings` and
// `americanoRowsOf` (lib/americano-standings.ts), exactly as the loader hands them. The presence rules the product's database-bound sites hold are in
// ONE import-free module, apps/web/src/lib/americano-presence-rules.ts (ruling "Task 12 N1/N2", ruling 56: imports go tools -> apps only), which the
// product calls and this twin CALLS too - no copy: the late-join round (`lateJoinRound`), the leave round and its open-round redraw
// (`americanoLeaveRound`, `openRoundRedrawOwed`: markAmericanoLeave), the leave writer's floor (`recordedLeaveRound`: writeLeave), the half-played
// round's sit-outs (`halfPlayedSitOuts`: americanoFieldAt) and the app's Time guard before the fold (`timeCallGuardReason`: timeCallRefusalReason).
// The one rule still written here is the ENGINE fold's refusal of an event after a Time (`AFTER_TIME_ALLOWED`; Task 12 re-review D7, deferred).
//
// DEFECT switches witness the checks (a deliberately WRONG product): `skewedRotation` (the same players sit every round, RB7-B1), `skewedRedraw` and
// `skewedMexicanoSitters` (the highest rotation sits, RB7-B6), `staleSeatOnLeave` and `staleMexicanoOpenRound` (a leaver stays in the rows still to be
// played, RB7-O9), `drawReadsTableBackwards` (a mexicano draw that seats the table upside down, RB7-L3), `rawTimeRefusal` (the engine's own ALREADY_DECIDED reaches the
// organiser, R4) and `lateJoinOffByOne`.
import { timeCallAdmitted } from "@seazn/engine/core";
import { drawMexicanoRound, generateAmericano, joinerSitOutBaseline, redrawAmericano, type AmericanoRound, type AmericanoRow as EngineRow } from "@seazn/engine/scheduling";
import type { StagePostBody } from "../lib/catalogue.ts";
import { americanoRowsOf, americanoStandings, type StandingsFixture, type StandingsPerson, type StandingsRow } from "../../../apps/web/src/lib/americano-standings.ts";
import { americanoLeaveRound, halfPlayedSitOuts, lateJoinRound as productLateJoinRound, neverInField, openRoundRedrawOwed, recordedLeaveRound, timeCallGuardReason } from "../../../apps/web/src/lib/americano-presence-rules.ts";
import { RefusedCall, type AmericanoViewOut, type CompleteOut, type EntrantInput, type EntrantMember, type EntrantRow, type FixtureRow, type GenerateOut, type PostedEvent, type StageRef, type StartOut, type WithdrawOut } from "../lib/driver/types.ts";
import { foldStream } from "../lib/fold.ts";
import { isTerminal } from "../lib/observed.ts";
import { sportModule } from "../lib/sport-cfg.ts";
import type { StreamEvent } from "../lib/streams/types.ts";
import { FakeLeagueDriver, type FakeFixture } from "./fake-driver.ts";

const SEED = 1;
/** The engine fold (core/events.js) refuses any event after an active Time except the ones that do not change the result; the app answers its refusal
 *  422 TIME_CALLED_NOT_OFFERED `time_called` (timeCalledRefusal). The engine's rule, not the app's (Task 12 re-review D7: pin it to the fold, deferred). */
const AFTER_TIME_ALLOWED: readonly string[] = ["core.note", "core.finalize", "core.void"];
const settle = <T>(fn: () => T): Promise<T> => new Promise((res, rej) => { try { res(fn()); } catch (e) { rej(e instanceof Error ? e : new Error(String(e))); } });

export interface ModelFakeAmericanoOptions {
  readonly skewedRotation?: boolean;
  readonly staleSeatOnLeave?: boolean;
  readonly staleMexicanoOpenRound?: boolean;
  readonly drawReadsTableBackwards?: boolean;
  readonly skewedRedraw?: boolean;
  readonly skewedMexicanoSitters?: boolean;
  readonly rawTimeRefusal?: boolean;
}
interface Pair { id: string; members: [string, string] }
interface Presence { joinedBefore: number; baseline: number; leftAfter?: number }

export class ModelFakeAmericano extends FakeLeagueDriver {
  readonly opts: ModelFakeAmericanoOptions;
  readonly #pairs: Pair[] = [];
  readonly presence = new Map<string, Presence>();
  #entrantSeq = 0;
  /** Every Time refusal the fake answered, by reason (a witness for the tests). */
  readonly timeRefusals: string[] = [];
  constructor(opts: ModelFakeAmericanoOptions = {}) { super(); this.opts = opts; }

  /** A new division is a clean slate (the model builds one per run on the one driver). */
  override createDivision(c: string, i: Parameters<FakeLeagueDriver["createDivision"]>[1]) {
    this.entrants = []; this.fixtures = []; this.members = new Map(); this.stage = null; this.completed = false; this.minted = 0;
    this.#pairs.length = 0; this.presence.clear(); this.absent.clear(); this.timeRefusals.length = 0; this.#entrantSeq = 0; this.keys.clear();
    return super.createDivision(c, i);
  }
  override acceptsStage(kind: string): boolean { return kind === "americano"; }
  override refuseStages(): never { throw new Error("fake: americano only"); }
  get mode(): "americano" | "mexicano" { return this.stage?.config.mode === "mexicano" ? "mexicano" : "americano"; }
  get timed(): boolean { return this.stage?.config.matchLength === "timed"; }
  #num(key: "courtCount" | "rounds", fallback: number): number { const v = this.stage!.config[key]; return typeof v === "number" ? v : fallback; }
  protected override foldCfgOf(f: FakeFixture): unknown {
    const cfg = super.foldCfgOf(f) as Record<string, unknown>;
    return this.timed ? { ...cfg, timed: true } : cfg;
  }

  // ---- the roster ----
  override addEntrants(_d: string, es: readonly EntrantInput[]): Promise<EntrantRow[]> {
    return settle(() => {
      this.log("addEntrants");
      const active = this.stage?.status === "active";
      if (active && es.some((e) => (e.members?.length ?? 0) !== 1)) {
        throw new RefusedCall("POST", "/api/v1/divisions/d1/entrants", 422, "AMERICANO_LATE_ENTRY_NEEDS_PERSON", "this session seats a player with one linked person", null, { entrant_id: "new" });
      }
      const added: EntrantRow[] = es.map((e) => ({ id: `e${++this.#entrantSeq}`, display_name: e.displayName, seed: e.seed, status: "registered", kind: e.kind }));
      added.forEach((row, i) => {
        this.entrants.push(row);
        const ms = es[i].members;
        if (ms !== undefined) this.members.set(row.id, this.rosterOf(row.id, ms));
      });
      if (active) for (const row of added) this.#join(row.id);
      return added.map((e) => ({ ...e }));
    });
  }
  override entrantMembers(entrantId: string): Promise<EntrantMember[]> {
    const pair = this.#pairs.find((p) => p.id === entrantId);
    if (pair !== undefined) return settle(() => pair.members.map((person_id) => ({ person_id, squad_number: null, is_captain: false })));
    return super.entrantMembers(entrantId);
  }
  override listEntrants(): Promise<EntrantRow[]> {
    return settle(() => [...this.entrants.map((e) => ({ ...e })), ...this.#pairs.map((p) => ({ id: p.id, display_name: p.members.join(" / "), seed: null, status: "registered", kind: "pair" }))]);
  }
  #personOf(entrantId: string): string | null { const ms = this.members.get(entrantId) ?? []; return ms.length === 1 ? ms[0].person_id : null; }
  /** The session's players: an active entrant of one person. */
  players(): string[] {
    return this.entrants.filter((e) => e.status === "registered" && this.#personOf(e.id) !== null).sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9)).map((e) => this.#personOf(e.id)!);
  }
  #pairOf(a: string, b: string): string {
    const m = [a, b].sort() as [string, string];
    const found = this.#pairs.find((p) => p.members[0] === m[0] && p.members[1] === m[1]);
    if (found !== undefined) return found.id;
    const minted = { id: `pe${this.#pairs.length + 1}`, members: m };
    this.#pairs.push(minted);
    return minted.id;
  }
  #persons(entrantId: string | null): string[] {
    if (entrantId === null) return [];
    const pair = this.#pairs.find((p) => p.id === entrantId);
    return pair !== undefined ? [...pair.members] : (this.members.get(entrantId) ?? []).map((m) => m.person_id);
  }

  // ---- rows ----
  #live(): FakeFixture[] { return this.fixtures.filter((f) => f.status !== "cancelled" && f.home_entrant_id !== null && f.away_entrant_id !== null); }
  #started(f: FakeFixture): boolean { return f.status !== "scheduled" || f.events.length > 0; }
  #roundSeated(r: number): Set<string> { return new Set(this.#live().filter((f) => f.round_no === r).flatMap((f) => [...this.#persons(f.home_entrant_id), ...this.#persons(f.away_entrant_id)])); }
  #highest(started: boolean): number { return this.#live().reduce((hi, f) => (!started || this.#started(f) ? Math.max(hi, f.round_no ?? 0) : hi), 0); }
  /** RB7-O5/O7: an americano joins before the round after its last started one; a mexicano before its next draw. */
  lateJoinRound(): number { return productLateJoinRound(this.mode, this.#live().map((f) => ({ round_no: f.round_no ?? 0, started: this.#started(f) }))); }
  #presentAt(p: string, r: number): boolean { const x = this.presence.get(p); return x !== undefined && x.joinedBefore <= r && (x.leftAfter === undefined || r <= x.leftAfter); }
  /** The product's table over the fixtures as they stand: `americanoStandings`, called, not copied (byes B7, credits B10, the points, the places). */
  productTable(): StandingsRow[] {
    const module = sportModule(this.sport);
    const everyone = this.entrants.filter((x) => this.#personOf(x.id) !== null);
    const persons: StandingsPerson[] = everyone.map((e) => {
      const person = this.#personOf(e.id)!;
      const x = this.presence.get(person);
      return { person_id: person, name: person, active: e.status === "registered", joined_before_round: x?.joinedBefore ?? 1, left_at: null, left_after_round: x?.leftAfter ?? null };
    });
    const fixtures: StandingsFixture[] = this.fixtures.filter((f) => f.home_entrant_id !== null && f.away_entrant_id !== null).map((f) => {
      const home = f.home_entrant_id!;
      const away = f.away_entrant_id!;
      const folded = foldStream(module, this.foldCfgOf(f), home, away, f.events);
      const pts = folded.timeCall !== null ? { home: folded.timeCall.home, away: folded.timeCall.away } : (module as { americano?: { pointsWon(s: unknown): { home: number; away: number } } }).americano?.pointsWon(folded.state) ?? { home: 0, away: 0 };
      const forfeit = f.events.find((e) => e.type === "core.forfeit");
      const by = (forfeit?.payload as { by?: string } | undefined)?.by ?? null;
      const counted = f.status === "decided" || f.status === "finalized" || (f.status === "abandoned" && this.timed && f.events.some((e) => e.type === "core.start"));
      const outcome = folded.outcome as { kind?: string; winner?: string } | null;
      return {
        id: f.id, round_no: f.round_no ?? 0, created_at: new Date(Date.UTC(2026, 0, 1, 0, f.round_no ?? 0)).toISOString(), status: f.status, expunged: false,
        home: { entrant_id: home, persons: this.#persons(home), score: counted && by === null ? pts.home : null },
        away: { entrant_id: away, persons: this.#persons(away), score: counted && by === null ? pts.away : null },
        forfeit_by: by, absent: by === null ? [] : (this.absent.get(f.id) ?? []),
        winner: f.status === "abandoned" ? null : outcome?.kind === "win" ? (outcome.winner === home ? "home" : outcome.winner === away ? "away" : null) : null,
        began: f.events.some((e) => e.type === "core.start"),
      };
    });
    return americanoStandings(persons, fixtures, { byeCredit: "average", matchLength: this.timed ? "timed" : "game_out", roundMinutes: this.timed ? 12 : null }, []);
  }
  /** Persons the withdrawal cascade marked absent on a no-show court (O1: the writer marks the leaver). */
  readonly absent = new Map<string, string[]>();
  /** The engine's draw rows over the product's table: `americanoRowsOf`, called (B9/B10: byes = withheld + credits, rotation = byes + baseline). */
  #engineRows(players: readonly string[]): EngineRow[] {
    const rows = americanoRowsOf(this.productTable().filter((r) => players.includes(r.person_id)), new Map([...this.presence].map(([p, x]) => [p, { sit_out_baseline: x.baseline }])));
    return rows;
  }
  /** A person's rotation BEFORE `round` as a draw reads it: `americanoFieldAt` (server/usecases/americano.ts, database-bound and so copied): the table's rotation
   *  (byes of the finished rounds + credits + baseline: `americanoRowsOf`, called) plus each earlier round NOT yet finished that the person was in the field for
   *  and was seated on no court - a half-played round's sitters read as having sat. */
  #rotation(p: string, round: number): number {
    const seatedByRound = new Map([...new Set(this.fixtures.map((f) => f.round_no ?? 0))].map((q) => [q, this.#roundSeated(q)] as const));
    const finished = (q: number) => {
      const rows = this.fixtures.filter((f) => f.round_no === q && f.home_entrant_id !== null);
      return rows.length > 0 && rows.every((f) => isTerminal(f.status));
    };
    return (this.#engineRows([p])[0]?.rotation ?? 0) + (halfPlayedSitOuts(seatedByRound, round, [p], finished, (q, r) => this.#presentAt(q, r)).get(p) ?? 0);
  }
  #join(entrantId: string): void {
    const person = this.#personOf(entrantId);
    if (person === null) return;
    const jb = this.lateJoinRound();
    const others = this.players().filter((p) => p !== person && this.#presentAt(p, jb));
    // B9: the joiner's baseline is the present field's fewest rotation - `joinerSitOutBaseline`, the engine's, over the product's own rotation.
    const baseline = joinerSitOutBaseline(new Map(others.map((p) => [p, this.#rotation(p, jb)])));
    this.presence.set(person, { joinedBefore: jb, baseline });
    if (this.mode === "americano" && this.#highest(false) > 0) this.#redraw(jb);
  }

  // ---- draws ----
  #seatRound(round: AmericanoRound): number {
    let n = 0;
    for (const m of round.matches) { this.seat(round.roundNo, this.#pairOf(m.team1[0], m.team1[1]), this.#pairOf(m.team2[0], m.team2[1]), { ext_key: m.id }); n++; }
    return n;
  }
  #skewed(players: readonly string[], rounds: number): AmericanoRound[] {
    const courts = Math.min(Math.floor(players.length / 4), this.#num("courtCount", 1));
    const sitting = players.slice(courts * 4);
    return Array.from({ length: rounds }, (_, i) => ({
      roundNo: i + 1, byes: [...sitting], warnings: [],
      matches: Array.from({ length: courts }, (_, c) => { const q = players.slice(c * 4, c * 4 + 4); return { id: `am-r${i + 1}-c${c + 1}`, roundNo: i + 1, court: c + 1, team1: [q[0], q[1]] as [string, string], team2: [q[2], q[3]] as [string, string] }; }),
    }));
  }
  #history(before: number) {
    const byRound = new Map<number, { team1: [string, string]; team2: [string, string] }[]>();
    for (const f of this.#live().filter((x) => (x.round_no ?? 0) < before)) {
      const l = byRound.get(f.round_no!) ?? [];
      l.push({ team1: this.#persons(f.home_entrant_id) as [string, string], team2: this.#persons(f.away_entrant_id) as [string, string] });
      byRound.set(f.round_no!, l);
    }
    return [...byRound].sort((a, b) => a[0] - b[0]).map(([roundNo, matches]) => ({ roundNo, matches }));
  }
  /** O6, O8, O9: the rounds from `from` are drawn again for the present field; fewer than four cancel them (E13). */
  #redraw(from: number): void {
    if (from > this.#num("rounds", 3)) return; // every round started: nothing is left to draw again
    const present = this.players();
    this.fixtures = this.fixtures.filter((f) => (f.round_no ?? 0) < from || this.#started(f));
    if (present.length < 4) { for (const f of this.fixtures.filter((x) => (x.round_no ?? 0) >= from && !this.#started(x))) f.status = "cancelled"; return; }
    // B9, B10: each present player's rotation as the product reads it (`americanoRowsOf`: byes + credits + baseline). The skewed twin hands the draw the opposite order.
    const rot = new Map(present.map((p) => [p, this.#rotation(p, from)]));
    const top = Math.max(...rot.values());
    const sitOuts = this.opts.skewedRedraw === true ? new Map([...rot].map(([p, r]) => [p, top - r])) : rot;
    const planned = redrawAmericano({ players: present, courtCount: this.#num("courtCount", 1), fromRound: from, toRound: this.#num("rounds", 3), history: this.#history(from), sitOuts, drawSeed: SEED });
    for (const r of planned) this.#seatRound(r);
  }
  #mexicanoRound(roundNo: number): AmericanoRound {
    const players = this.players().filter((p) => this.#presentAt(p, roundNo));
    if (players.length < 4) throw new RefusedCall("POST", `/api/v1/stages/s1/${roundNo === 1 ? "generate" : "next-round"}`, 422, "STAGE_NOT_READY", "americano needs at least 4 individual players with linked persons");
    let rows = this.#engineRows(players).map((r) => ({ ...r, rotation: this.#rotation(r.playerId, roundNo) }));
    if (this.opts.drawReadsTableBackwards === true) { const top = Math.max(...rows.map((r) => r.pointsWon)); rows = rows.map((r) => ({ ...r, pointsWon: top - r.pointsWon })); }
    if (this.opts.skewedMexicanoSitters === true) { const top = Math.max(...rows.map((r) => r.rotation)); rows = rows.map((r) => ({ ...r, byes: top - r.byes, rotation: top - r.rotation })); }
    const partnerHistory = this.#live().map((f) => [this.#persons(f.home_entrant_id), this.#persons(f.away_entrant_id)]).flat().filter((x): x is [string, string] => x.length === 2);
    return drawMexicanoRound({ roundNo, courtCount: this.#num("courtCount", 1), rows, credit: "average", partnerHistory, drawSeed: SEED });
  }
  // ---- the stage's doors ----
  override start(): Promise<StartOut> {
    return settle(() => {
      this.log("start");
      const players = this.players();
      if (players.length < 4) throw new RefusedCall("POST", "/api/v1/divisions/d1/start", 422, "STAGE_NOT_READY", "americano needs at least 4 individual players with linked persons");
      for (const p of players) this.presence.set(p, { joinedBefore: 1, baseline: 0 });
      const rounds = this.mode === "americano" ? (this.opts.skewedRotation === true ? this.#skewed(players, this.#num("rounds", 3)) : generateAmericano(players, { courtCount: this.#num("courtCount", 1), rounds: this.#num("rounds", 3), drawSeed: SEED })) : [this.#mexicanoRound(1)];
      this.stage!.status = "active";
      return { division_id: "d1", status: "active", started: true, generated: rounds.reduce((n, r) => n + this.#seatRound(r), 0) };
    });
  }
  override generate(): Promise<GenerateOut> {
    return settle(() => { this.log("generate"); return { created: 0, existing: this.fixtures.length, fixtures: this.rows() }; });
  }
  nextRound(stageId = "s1"): Promise<GenerateOut> {
    return settle(() => {
      this.log("nextRound", stageId);
      const path = `/api/v1/stages/${stageId}/next-round`;
      if (this.mode !== "mexicano") throw new RefusedCall("POST", path, 422, "STAGE_NOT_MEXICANO", "not a mexicano stage");
      const played = this.#highest(false);
      if (played === 0) throw new RefusedCall("POST", path, 422, "STAGE_NOT_READY", "No round of this mexicano is drawn yet.", null, { reason: "mexicano_not_drawn" });
      if (this.fixtures.some((f) => f.round_no === played && !isTerminal(f.status))) throw new RefusedCall("POST", path, 409, "MEXICANO_ROUND_OPEN", `round ${played} is still being played`, null, { round: played });
      const created = this.#seatRound(this.#mexicanoRound(played + 1));
      return { created, existing: this.fixtures.length, fixtures: this.rows() };
    });
  }
  override async postStream(id: string, events: readonly StreamEvent[], prefix = ""): Promise<PostedEvent[]> {
    const out: PostedEvent[] = [];
    for (const ev of events) {
      const f = this.fixtures.find((x) => x.id === id);
      if (f !== undefined) this.#refuseTime(f, ev);
      out.push(...(await super.postStream(id, [ev], prefix)));
    }
    return out;
  }
  /** append-event.ts, Task 9: the app's own Time guards, before the fold. */
  #refuseTime(f: FakeFixture, ev: StreamEvent): void {
    const module0 = sportModule(this.sport);
    const hasTime = f.events.length > 0 && foldStream(module0, this.foldCfgOf(f), f.home_entrant_id!, f.away_entrant_id!, f.events).timeCall !== null;
    // The app's guard before the fold (the product's own rule, called), then the engine fold's refusal of anything after a Time (translated by the app to `time_called`).
    const before = ev.type === "core.time_called" ? timeCallGuardReason({ stageKind: "americano", admitted: () => timeCallAdmitted(module0 as never, this.foldCfgOf(f)), fixtureStatus: f.status }) : null;
    const reason = before ?? (hasTime && !AFTER_TIME_ALLOWED.includes(ev.type) ? "time_called" : null);
    if (reason === null) return;
    this.timeRefusals.push(reason);
    // R4: the engine's own refusal is translated to the coded 422 (timeCalledRefusal); the raw twin lets it through.
    if (reason === "time_called" && this.opts.rawTimeRefusal === true) throw new RefusedCall("POST", `/api/v1/fixtures/${f.id}/events`, 422, "ALREADY_DECIDED", "the match was decided by Time", null, { reason: "time_called_final" });
    throw new RefusedCall("POST", `/api/v1/fixtures/${f.id}/events`, 422, "TIME_CALLED_NOT_OFFERED", `Time not offered: ${reason}`, null, { fixtureId: f.id, reason });
  }
  override async withdraw(entrantId: string): Promise<WithdrawOut> {
    this.log("withdraw", entrantId);
    const e = this.entrants.find((x) => x.id === entrantId);
    if (e === undefined) throw new RefusedCall("POST", `/api/v1/entrants/${entrantId}/withdraw`, 404, "NOT_FOUND", "entrant not found");
    const person = this.#personOf(entrantId);
    e.status = "withdrawn";
    if (person !== null) {
      // markAmericanoLeave (americano-roster.ts): a mexicano's newest round with no started match is OPEN - she leaves after the round before it, and it is drawn again
      // without her; otherwise she leaves after the round the next draw / join is before. An americano's unstarted rounds are drawn again without her (O8).
      const { openRound: open, after } = americanoLeaveRound(this.mode, this.#live().map((f) => ({ round_no: f.round_no ?? 0, started: this.#started(f) })));
      const p = this.presence.get(person);
      // writeLeave (americano-presence.ts): a leave before the round before the person's own join is NEVER-IN-FIELD - recorded at joined - 1 (zero rounds
      // in the field, no redraw owed), never a 5xx (defect fix, ruling "candidate defect"; it was a plain Error, a 500).
      const left = p !== undefined ? recordedLeaveRound(after, p.joinedBefore) : after;
      if (p !== undefined) p.leftAfter = left;
      if (this.mode === "americano" && this.opts.staleSeatOnLeave !== true) this.#redraw(after + 1);
      // markAmericanoLeave: the open round is drawn again only when it held her (left before it).
      if (open !== null && openRoundRedrawOwed(open, left) && this.opts.staleMexicanoOpenRound !== true) {
        this.fixtures = this.fixtures.filter((f) => f.round_no !== open);
        if (this.players().filter((q) => this.#presentAt(q, open)).length >= 4) this.#seatRound(this.#mexicanoRound(open));
      }
      // The leaver's unplayed court in a round they were in becomes a no-show that credits the other three (designer's call 314; O1: the writer marks the leaver absent).
      for (const f of this.#live().filter((x) => (x.round_no ?? 0) <= left && !this.#started(x))) {
        const side = [f.home_entrant_id, f.away_entrant_id].find((s2) => this.#persons(s2).includes(person));
        if (side === undefined) continue;
        this.absent.set(f.id, [person]);
        await super.postStream(f.id, [{ type: "core.forfeit", payload: { by: side, reason: "withdrew" } }], `wd-${f.id}`);
      }
    }
    return { entrant_id: entrantId, status: "withdrawn", policy: "expunge", walkovers: 0, voided: 0, skipped_cancelled: 0, walked_over_held: 0 };
  }
  override completeStage(): Promise<CompleteOut> {
    return settle(() => {
      this.log("completeStage");
      if (this.completed) return { completed: false, already_complete: true, events: [] };
      if (this.fixtures.length === 0 || this.fixtures.some((f) => !isTerminal(f.status))) return { completed: false, events: [] };
      this.completed = true;
      return { completed: true, events: [{ type: "stage_completed", finalRanks: this.entrants.filter((x) => this.#personOf(x.id) !== null).map((x) => x.id) }] };
    });
  }
  override americanoView(stageId: string): Promise<AmericanoViewOut> {
    return settle(() => {
      this.log("americanoView", stageId);
      const table = this.productTable();
      const rounds = [...new Set(this.fixtures.map((f) => f.round_no ?? 0))].sort((a, b) => a - b);
      return {
        mode: this.mode,
        rounds: rounds.map((round_no) => ({ round_no, matches: this.fixtures.filter((f) => f.round_no === round_no).map((f) => ({ fixture_id: f.id, status: f.status, team1: { entrant_id: f.home_entrant_id ?? "" }, team2: { entrant_id: f.away_entrant_id ?? "" } })) })),
        leaderboard: table.map((r) => ({ person_id: r.person_id, points: r.points, games: r.games, place: r.place, byes: r.byes, credits: r.credits })),
        late_join_round: this.lateJoinRound(), court_count: this.#num("courtCount", 1), field_size: this.players().length,
        // americano.ts americanoView: a person never in the field changed no round - no chip. The product's own predicate, called (ruling "defect I-1").
        field_changes: [...this.presence].filter(([, x]) => !neverInField({ joined_before_round: x.joinedBefore, left_after_round: x.leftAfter ?? null })).filter(([, x]) => x.joinedBefore > 1 || x.leftAfter !== undefined).map(([person_id, x]) => ({ person_id, joined_before_round: x.joinedBefore, left_after_round: x.leftAfter ?? null })),
      };
    });
  }
  override postStages(d: string, stages: readonly StagePostBody[]): Promise<StageRef[]> { return super.postStages(d, stages); }
  rowsOfRound(r: number): FixtureRow[] { return this.rows().filter((f) => f.round_no === r); }
  /** Persons of a minted pair, for the tests. */
  personsOf(entrantId: string): string[] { return this.#persons(entrantId); }
}

