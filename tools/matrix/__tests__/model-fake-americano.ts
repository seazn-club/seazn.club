// W7a app PR B, Task 12: the americano / mexicano twin the state model runs against offline (the model's own driver double, as
// model-fake-double-elim.ts is for the double elimination). It plays the PRODUCT's observable rules over the ENGINE's own draws
// (`generateAmericano`, `redrawAmericano`, `drawMexicanoRound`, `rankAmericano`, `timeCallAdmitted`), never the model's expectations:
// a late add after Start needs exactly one person (422 AMERICANO_LATE_ENTRY_NEEDS_PERSON) and redraws an americano's unstarted rounds, a mexicano
// takes the joiner at its next draw; a withdrawal draws the rest again without the leaver and turns their unstarted court into a no-show; a Time
// is offered only on a timed session's match in play and refused by name (TIME_CALLED_NOT_OFFERED) otherwise or after one.
//
// Three DEFECT switches witness the checks (a deliberately WRONG product): `skewedRotation` (the same players sit every round, RB7-B1),
// `staleSeatOnLeave` (a leaver stays in the rows still to be played, RB7-O9) and `drawIgnoresTable` (a mexicano draw that reads no points, RB7-L3).
import { timeCallAdmitted } from "@seazn/engine/core";
import { drawMexicanoRound, generateAmericano, redrawAmericano, type AmericanoRound } from "@seazn/engine/scheduling";
import { rankAmericano, type AmericanoRow as EngineRow } from "@seazn/engine/scheduling";
import type { StagePostBody } from "../lib/catalogue.ts";
import { RefusedCall, type AmericanoViewOut, type CompleteOut, type EntrantInput, type EntrantMember, type EntrantRow, type FixtureRow, type GenerateOut, type PostedEvent, type StageRef, type StartOut, type WithdrawOut } from "../lib/driver/types.ts";
import { foldStream } from "../lib/fold.ts";
import { isTerminal } from "../lib/observed.ts";
import { sportModule, stageCfg } from "../lib/sport-cfg.ts";
import type { StreamEvent } from "../lib/streams/types.ts";
import { FakeLeagueDriver, type FakeFixture } from "./fake-driver.ts";

const SEED = 1;
const settle = <T>(fn: () => T): Promise<T> => new Promise((res, rej) => { try { res(fn()); } catch (e) { rej(e); } });

export interface ModelFakeAmericanoOptions {
  readonly skewedRotation?: boolean;
  readonly staleSeatOnLeave?: boolean;
  readonly drawIgnoresTable?: boolean;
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
    this.#pairs.length = 0; this.presence.clear(); this.#entrantSeq = 0; this.keys.clear();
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
        const ms = es[i]!.members;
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
  #personOf(entrantId: string): string | null { const ms = this.members.get(entrantId) ?? []; return ms.length === 1 ? ms[0]!.person_id : null; }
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
  lateJoinRound(): number { return (this.mode === "mexicano" ? this.#highest(false) : this.#highest(true)) + 1; }
  #presentAt(p: string, r: number): boolean { const x = this.presence.get(p); return x !== undefined && x.joinedBefore <= r && (x.leftAfter === undefined || r <= x.leftAfter); }
  /** A person's rotation through round `through`: baseline + the rounds they sat while present. */
  #rotation(p: string, through: number): number {
    let n = this.presence.get(p)?.baseline ?? 0;
    for (let r = 1; r <= through; r++) if (this.#presentAt(p, r) && this.#live().some((f) => f.round_no === r) && !this.#roundSeated(r).has(p)) n++;
    return n;
  }
  #join(entrantId: string): void {
    const person = this.#personOf(entrantId);
    if (person === null) return;
    const jb = this.lateJoinRound();
    const others = this.players().filter((p) => p !== person && this.#presentAt(p, jb));
    const baseline = others.length === 0 ? 0 : Math.min(...others.map((p) => this.#rotation(p, jb - 1)));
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
      matches: Array.from({ length: courts }, (_, c) => { const q = players.slice(c * 4, c * 4 + 4); return { id: `am-r${i + 1}-c${c + 1}`, roundNo: i + 1, court: c + 1, team1: [q[0]!, q[1]!] as [string, string], team2: [q[2]!, q[3]!] as [string, string] }; }),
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
    const sitOuts = new Map(present.map((p) => [p, this.#rotation(p, from - 1)]));
    const planned = redrawAmericano({ players: present, courtCount: this.#num("courtCount", 1), fromRound: from, toRound: this.#num("rounds", 3), history: this.#history(from), sitOuts, drawSeed: SEED });
    for (const r of planned) this.#seatRound(r);
  }
  #mexicanoRound(roundNo: number): AmericanoRound {
    const players = this.players().filter((p) => this.#presentAt(p, roundNo));
    if (players.length < 4) throw new RefusedCall("POST", `/api/v1/stages/s1/${roundNo === 1 ? "generate" : "next-round"}`, 422, "STAGE_NOT_READY", "americano needs at least 4 individual players with linked persons");
    const points = this.#points();
    const rows: EngineRow[] = players.map((p) => ({
      playerId: p, pointsWon: this.opts.drawIgnoresTable === true ? 0 : (points.get(p)?.won ?? 0), pointsConceded: 0, matchesWon: 0,
      gamesPlayed: points.get(p)?.games ?? 0, byes: this.#rotation(p, roundNo - 1), rotation: this.#rotation(p, roundNo - 1),
    }));
    const partnerHistory = this.#live().map((f) => [this.#persons(f.home_entrant_id), this.#persons(f.away_entrant_id)]).flat().filter((x): x is [string, string] => x.length === 2);
    return drawMexicanoRound({ roundNo, courtCount: this.#num("courtCount", 1), rows, credit: "average", partnerHistory, drawSeed: SEED });
  }
  /** Points won and games played per person over the COUNTED matches (decided), in the sport's own unit (`module.americano.pointsWon`, a Time's score as called). */
  #points(): Map<string, { won: number; lost: number; games: number }> {
    const out = new Map<string, { won: number; lost: number; games: number }>();
    const module = sportModule(this.sport);
    for (const f of this.#live().filter((x) => x.status === "decided" && x.home_entrant_id !== null)) {
      const folded = foldStream(module, this.foldCfgOf(f), f.home_entrant_id!, f.away_entrant_id!, f.events);
      const won = folded.timeCall !== null ? { home: folded.timeCall.home, away: folded.timeCall.away } : (module as { americano?: { pointsWon(s: unknown): { home: number; away: number } } }).americano?.pointsWon(folded.state) ?? { home: 0, away: 0 };
      for (const [side, mine, theirs] of [[f.home_entrant_id, won.home, won.away], [f.away_entrant_id, won.away, won.home]] as const) {
        for (const p of this.#persons(side)) {
          const row = out.get(p) ?? { won: 0, lost: 0, games: 0 };
          row.won += mine; row.lost += theirs; row.games++;
          out.set(p, row);
        }
      }
    }
    return out;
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
    const no = (reason: string): never => { this.timeRefusals.push(reason); throw new RefusedCall("POST", `/api/v1/fixtures/${f.id}/events`, 422, "TIME_CALLED_NOT_OFFERED", `Time not offered: ${reason}`, null, { fixtureId: f.id, reason }); };
    const module = sportModule(this.sport);
    if (ev.type === "core.time_called") {
      if (!timeCallAdmitted(module as never, this.foldCfgOf(f))) no("game_out");
      if (f.status === "scheduled") no("not_in_play");
    }
    if (f.events.length > 0 && foldStream(module, this.foldCfgOf(f), f.home_entrant_id!, f.away_entrant_id!, f.events).timeCall !== null && !["core.note", "core.finalize", "core.void"].includes(ev.type)) no("time_called");
  }
  override async withdraw(entrantId: string): Promise<WithdrawOut> {
    this.log("withdraw", entrantId);
    const e = this.entrants.find((x) => x.id === entrantId);
    if (e === undefined) throw new RefusedCall("POST", `/api/v1/entrants/${entrantId}/withdraw`, 404, "NOT_FOUND", "entrant not found");
    const person = this.#personOf(entrantId);
    const last = this.mode === "mexicano" ? this.#highest(false) : this.#highest(true);
    e.status = "withdrawn";
    if (person !== null) {
      const p = this.presence.get(person);
      if (p !== undefined) p.leftAfter = last;
      // The leaver's unplayed court in a round they were in becomes a no-show that credits the other three (designer's call 314).
      for (const f of this.#live().filter((x) => (x.round_no ?? 0) <= last && !this.#started(x))) {
        const side = [f.home_entrant_id, f.away_entrant_id].find((s) => this.#persons(s).includes(person));
        if (side !== undefined) await super.postStream(f.id, [{ type: "core.forfeit", payload: { by: side, reason: "withdrew" } }], `wd-${f.id}`);
      }
      if (this.mode === "americano" && this.opts.staleSeatOnLeave !== true) this.#redraw(last + 1);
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
      const pts = this.#points();
      const rounds = [...new Set(this.fixtures.map((f) => f.round_no ?? 0))].sort((a, b) => a - b);
      const over = (r: number) => this.fixtures.filter((f) => f.round_no === r).every((f) => isTerminal(f.status));
      const everyone = this.entrants.filter((x) => this.#personOf(x.id) !== null).map((x) => this.#personOf(x.id)!);
      const rows: EngineRow[] = everyone.map((p) => {
        const byes = rounds.filter((r) => over(r) && this.#presentAt(p, r) && !this.#roundSeated(r).has(p)).length;
        const got = pts.get(p);
        return { playerId: p, pointsWon: got?.won ?? 0, pointsConceded: got?.lost ?? 0, matchesWon: 0, gamesPlayed: got?.games ?? 0, byes, rotation: byes };
      });
      const placed = rankAmericano(rows, "average");
      return {
        mode: this.mode,
        rounds: rounds.map((round_no) => ({ round_no, matches: this.fixtures.filter((f) => f.round_no === round_no).map((f) => ({ fixture_id: f.id, status: f.status, team1: { entrant_id: f.home_entrant_id ?? "" }, team2: { entrant_id: f.away_entrant_id ?? "" } })) })),
        leaderboard: placed.map((pl) => ({ person_id: pl.playerId, points: (pts.get(pl.playerId)?.won ?? 0), games: pts.get(pl.playerId)?.games ?? 0, place: pl.rank, byes: rows.find((r) => r.playerId === pl.playerId)!.byes, credits: 0 })),
        late_join_round: this.lateJoinRound(), court_count: this.#num("courtCount", 1), field_size: this.players().length,
        field_changes: [...this.presence].filter(([, x]) => x.joinedBefore > 1 || x.leftAfter !== undefined).map(([person_id, x]) => ({ person_id, joined_before_round: x.joinedBefore, left_after_round: x.leftAfter ?? null })),
      };
    });
  }
  override postStages(d: string, stages: readonly StagePostBody[]): Promise<StageRef[]> { return super.postStages(d, stages); }
  rowsOfRound(r: number): FixtureRow[] { return this.rows().filter((f) => f.round_no === r); }
  /** Persons of a minted pair, for the tests. */
  personsOf(entrantId: string): string[] { return this.#persons(entrantId); }
}
