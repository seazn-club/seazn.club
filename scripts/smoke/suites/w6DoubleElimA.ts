// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { appendScoreEvent, call, check, html, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";
import { divWithTestId } from "../title-banner.ts";
// The reference's dead-seat table, written FROM THE RULEBOOK (RB6-B1..B3, E6) by a separate hand: every expected dead line below is its answer,
// never what the app stored. `LB a.b` is the stored `ext_key` `lb-r{a-1}-i{b-1}` (plan, "The rules stated once").
import { doubleElimDeadLines } from "../../../packages/reference/src/draw-dead-seats.ts";
// The same hand's places for a finished double elimination (RB6-R3, X-FR-7), from who went out where.
import { placesRB6 } from "../../../packages/reference/src/families/bracket-finish.ts";

/**
 * W6 double elimination, app PR A (spec 2026-11-23-format-matrix-w6-double-elim-design.md) — the app PR's smoke proof, over real HTTP against a
 * live server. One counted check per task that owes one, each beside the state it proves; the rulebook's RB6 rows are cited in the labels.
 *
 * T4 (RB6-B1..B4): a non-power-of-two draw stores the draw marks and a dead line is never placed. A double elimination of five, generated and
 * placed by BUILD + apply: the reference's three dead lines (LB 1.1, LB 1.2 void, LB 2.2) hold no time and no court, the void line is stored
 * `abandoned` with no seat and no outcome, and the four dead seats carry the draw mark. The positive pair: a field of eight (nothing dead — a
 * NAMED empty case) stores no mark and no void line.
 *
 * T5 (RB6-B3, B4; Review Focus 5): a FED double elimination's desk draw row. A league of six feeding a double elimination of its top five
 * (`timing: "setup"`): the stage is drawn on day one with its four dead seats already marked, the desk owes the draw (`needs_draw_stage`) until
 * the seed proposal is confirmed, and after the confirm no draw is owed, the marks are unchanged and the five qualifiers are seated.
 *
 * T6 (call 32; ruling 306(d)): a stored void line is settled. A double elimination of five with auto-progress on, played line by line: the stage
 * stays active after every result but the last and is `complete` after it, with no manual Complete (the open count used to wait on the void
 * line for ever). The same field with auto-progress OFF holds at the last result and the organiser's own Complete is accepted over the void line.
 * (The plan's "a league advances over an earlier No result" needs an online-chess No result, which no v1 route writes: it is pinned by
 * `open-count-void.test.ts`, and replaced here by the auto-progress-off pair.)
 *
 * T8 (RB6-P1..P3): Rebuild carries a double elimination's slots by lane role. A four laid out line by line (each line its own hour; the grand
 * final alone on Court 2), a fifth entrant and a Rebuild: the grand final still holds the grand final's court and time, and the answer reports
 * six kept, none freed and two unscheduled (the new lines hold none).
 *
 * T9 (RB6-L1..L4, B6): a late player joins winners'-bracket round 1. Seven seeded in a frame of eight (one bye, held by seed 1), Started: the
 * newcomer plays the bye holder, the line is a match again, and LB 1.1 — one dead seat at seven — is live (no mark, no void), exactly the
 * reference's set for eight.
 *
 * T10 (rulings 263, 271): a withdrawn winners'-bracket round-1 seat is taken by the next late player (case (2)); an AUTOMATIC arrival (a
 * reinstated player) waits, one tap on the place route gives them their own seat back, a second tap is refused 409 KO_LATE_ENTRY_NOT_WAITING.
 *
 * T11 (RB6-E1, E2): 0 and 1 entrants are refused by name. Generate on an empty stage and on a one-entrant stage is 422 DE_TOO_FEW_ENTRANTS with
 * no fixture written, Start with one entrant is the same code and the division stays in setup; the positive pair: two entrants generate.
 *
 * T12 (MB-007, MB-010; FX-G2 for this kind): Generate over a drawn bracket reconciles it. A sixth entrant on a five takes a bye in place
 * (`in_place`, `placed` = the newcomer, no line inserted); a fourth drawn and a fifth entrant crosses the frame (`regenerated`); a second
 * Generate is the named `noop`, and so is Generate on a STARTED double elimination after a withdrawal (it used to be a 500).
 *
 * T12b: Start on a drawn four with a fifth entrant is refused by name, `KO_START_NEEDS_UPDATE_DRAW`, the division stays in setup, and after
 * Update draw (the same Generate) the same Start passes.
 *
 * T3 of app PR B (RB6-R3, X-FR-7, X-FR-9; ST-G33): a finished double elimination shares its places by exit round. An 8-draw of badminton,
 * played out line by line (the home side wins) and completed, on a PUBLIC competition: the public standings document holds the rulebook's eight
 * places, two entrants at 5th and two at 7th, none nulled. The expected places are the reference's (`placesRB6`) over the exits read from the
 * stored losers'-bracket lines, never the app's own table.
 *
 * T5 of app PR B (X-DE-11, X-DE-12; RB6-G6, G7, G11; owner rulings 293, 298): the grand-final reset is seated only when owed, and is a stored fact.
 * Two fours with the reset on, played to a title (every line but the grand final won by the home side; the grand final by the side the case asks
 * for, found by WHO it is - the winners' champion or the losers' champion, read off the stored finals of the two lanes - never by which seat is home):
 * the losers' champion wins GF1 and the reset is OWED (both finalists seated, the stage not complete, Complete refuses to end it, the reset is
 * played and its winner is the public champion); the winners' champion wins GF1 and the reset is NOT owed (the stored void line - abandoned, no
 * outcome, no seat - and Complete ends the stage on GF1's winner).
 *
 * T6 of app PR B (X-CH-9, X-DE-11): the LIVE division page's title banner follows the stored reset row, not GF1's seat order. Two fours with the reset on and GF1 unplayed, taken
 * through the real Withdraw door: both finalists out -> the page says the title is vacant; the winners' champion out -> the page crowns the losers' champion (the AWAY seat, the
 * walkover's winner). The expected champion is the losers' champion found by identity before the withdrawal, never read off the page.
 *
 * T8 of app PR B (X-CH-10 <- RB6-C5; owner rulings 267, 305(b)): joint winners on a double elimination's deciding match, over the real route. Two fours with the reset
 * on: (a) GF1 unplayed and seated takes the ruling - the reset it would have earned is the stored void line (abandoned, no outcome, no seat), the stage completes, the
 * public places are the reference's (`placesRB6`, a joint title: both finalists 1st, nobody 2nd), and the Undo brings back GF1 open and the reset "if needed"; (b) the
 * losers' champion wins GF1, the reset is owed, and the ruling on the RESET settles it - GF1 keeps its result, the stage completes, both finalists are 1st, and the Undo
 * owes the reset again. The finalists are read off the stored lanes' last lines, never from seat order.
 *
 * Badminton only, on purpose: a bracket's dead seats, reconcile and late entry read no sport field (the generator and the reference are keyed on
 * the field size), and the one sport-dependent write, the scorer's result, is the same `core.start` + game summaries for every line here. The
 * second-sport halves live where a database runs both: `double-elim-start-reconcile.test.ts` ("repeats the placement in a second sport") and
 * `open-count-void.test.ts` ("advances in another sport too").
 *
 * Own fresh owner; keyless; every read and write is a v1 route. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=w6DoubleElimA runs it alone (SELECTABLE_SUITES).
 */
export async function w6DoubleElimASuite(): Promise<void> {
  // T4: 2. T5: 1. T6: 2. T8: 1. T9: 1. T10: 2. T11: 1. T12: 3 (in place, redrawn, noop twice). T12b: 1. App B T3: 1. App B T4: 1. App B T5: 2. App B T6: 1. App B T8: 1. App B T9: 2. App B T11: 1.
  const EXPECTED_CHECKS = 23;
  let checked = 0;
  const w6Check = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+w6a_${tag}@resend.dev`);
  const orgId = who.org_id;
  // Pro: this suite seats a dozen divisions on a few competitions, past Community's 4 divisions per competition. Nothing checked here is plan-gated.
  await setPlan(orgId, "pro", owner);
  const venueId = v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/orgs/${orgId}/venues`, "POST", { name: `W6a Venue ${tag}` }))?.id;
  const courts: string[] = [];
  for (const name of ["Court 1", "Court 2"]) {
    const court = v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/orgs/${orgId}/venues/${venueId}/courts`, "POST", { name }));
    if (court) courts.push(court.id);
  }

  // Three divisions to a competition, so the plan's per-competition caps never decide a check.
  let compId: string | undefined;
  let divisionsInComp = 0;
  async function division(label: string) {
    if (compId === undefined || divisionsInComp >= 3) {
      compId = v1data<{ id: string } | undefined>(
        await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 Double Elim A ${compId === undefined ? 1 : "next"} ${tag}`, visibility: "private" }),
      )?.id;
      divisionsInComp = 0;
    }
    divisionsInComp++;
    const id = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", { name: label, sport_key: "badminton", variant_key: "bwf", config: {} }),
    )?.id;
    return id;
  }

  type Label = { key?: string; params?: { from?: string } } | null | undefined;
  type Fx = {
    id: string;
    stage_id: string;
    round_no: number;
    seq_in_round: number;
    ext_key?: string | null;
    home_entrant_id: string | null;
    away_entrant_id: string | null;
    home_slot_label?: Label;
    away_slot_label?: Label;
    scheduled_at: string | null;
    court_id: string | null;
    status: string;
    outcome?: unknown;
  };
  type Entrant = { id: string; seed: number | null; status?: string };
  type LateEntry = { format?: string; case?: string; fixture_id?: string; opponent_id?: string } | undefined;

  /** The draw mark's own spelling (RB6 "The draw mark"): the bye key with `params.from === "draw"`. */
  const isMark = (l: Label): boolean => l?.key === "bracket.slot.bye" && l.params?.from === "draw";
  const marks = (f: Fx) => (isMark(f.home_slot_label) ? 1 : 0) + (isMark(f.away_slot_label) ? 1 : 0);
  /** `LB a.b` -> the stored ext_key. */
  const lbKey = (round: number, game: number) => `lb-r${round - 1}-i${game - 1}`;
  /** The reference's dead lines for a field of n: `{ext_key -> 1 | 2}`. */
  const refDead = (n: number) => new Map(doubleElimDeadLines(n).map((d) => [lbKey(d.round, d.game), d.dead as number]));
  const refMarks = (n: number) => [...refDead(n).values()].reduce((s, v) => s + v, 0);
  const placedLine = (f: Fx) => f.scheduled_at !== null || f.court_id !== null;

  const settingsOf = (extra: Record<string, unknown> = {}) => ({
    startAt: "2030-08-01T09:00:00.000Z",
    matchMinutes: 30,
    gapMinutes: 0,
    courts,
    perEntrantMinRest: 0,
    blackouts: [],
    sessionWindows: [],
    ...extra,
  });

  /** A badminton double elimination of `n` seeded entrants on its own division. `generate` / `start` default true / false. App B Task 9: a new stage stores the reset ON,
   *  and every check below that uses this helper was written for the single match, so the default here is `bracketReset: false` unless a case sends its own config. */
  async function de(
    label: string,
    n: number,
    o: { generate?: boolean; start?: boolean; settings?: boolean; autoProgress?: boolean; stageConfig?: Record<string, unknown> } = {},
  ) {
    const divId = await division(label);
    const added =
      n > 0
        ? await v1(
            owner,
            `/api/v1/divisions/${divId}/entrants`,
            "POST",
            Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `${label} P${i + 1} ${tag}`, seed: i + 1 })),
          )
        : undefined;
    if (o.autoProgress) await v1(owner, `/api/v1/divisions/${divId}`, "PATCH", { auto_progress: true });
    const stageId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "double_elim", name: label, config: o.stageConfig ?? { bracketReset: false } }),
    )?.id;
    if (o.settings) await v1(owner, `/api/v1/divisions/${divId}/schedule-settings`, "PUT", { tz: "UTC", config: settingsOf() });
    const generated = o.generate === false ? undefined : await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = o.start ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    const fixtures = async () =>
      (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    const entrants = async () => v1data<Entrant[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/entrants`)) ?? [];
    const stageStatus = async () =>
      (v1data<{ id: string; status: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`)) ?? []).find((s) => s.id === stageId)?.status;
    return { divId, stageId, added: added?.status, generated, started, fixtures, entrants, stageStatus };
  }
  const addEntrant = (divId: string | undefined, name: string, seed?: number) =>
    v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", { kind: "individual", display_name: `${name} ${tag}`, ...(seed === undefined ? {} : { seed }) });

  /** Home side wins two games to love, through the scorer's own route; true when the deciding event landed. */
  async function homeWins(fixtureId: string): Promise<boolean> {
    await appendScoreEvent(owner, fixtureId, "core.start", {});
    await appendScoreEvent(owner, fixtureId, "badminton.game.summary", { home: 21, away: 10 });
    const last = await appendScoreEvent(owner, fixtureId, "badminton.game.summary", { home: 21, away: 12 });
    return last.status < 300;
  }
  const playable = (f: Fx) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null;

  // ─── Check 1 (T4; RB6-B1..B4): the draw marks and the slots ────────────────────────────────────────────────────────────────────────────────
  // Five seeded on two courts, generated and placed by BUILD + apply. Expected (the reference, rulebook §5): three dead lines — LB 1.1 (one dead seat),
  // LB 1.2 (two: void) and LB 2.2 (one) — four dead seats, each carrying the draw mark; the void line is `abandoned` with no seat and no outcome; and
  // none of the three holds a time or a court after BUILD, while some other line does (the positive pair).
  {
    const ko = await de("Dead lines", 5, { settings: true });
    const ref = refDead(5);
    const lines = await ko.fixtures();
    const build = v1data<{ assignments?: { fixture_id: string; scheduled_at: string; court_id: string }[] } | undefined>(
      await v1(owner, `/api/v1/stages/${ko.stageId}/schedule/auto`, "POST", { only_unlocked: false }),
    );
    const applied = await v1(owner, `/api/v1/stages/${ko.stageId}/schedule/apply`, "POST", {
      assignments: (build?.assignments ?? []).map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
      source: "auto",
    });
    const after = await ko.fixtures();
    const voidKey = [...ref].find(([, v]) => v === 2)?.[0];
    const voidLine = after.find((f) => f.ext_key === voidKey);
    const marksOk = lines.length > 0 && lines.every((f) => marks(f) === (ref.get(f.ext_key ?? "") ?? 0));
    const totalMarks = lines.reduce((s, f) => s + marks(f), 0);
    const deadLines = after.filter((f) => ref.has(f.ext_key ?? ""));
    const slotted = after.filter(placedLine);
    const ok =
      ko.generated?.status === 200 && lines.length === 14 && ref.size === 3 && refMarks(5) === 4 && marksOk && totalMarks === 4 &&
      voidLine !== undefined && voidLine.status === "abandoned" && voidLine.outcome == null && voidLine.home_entrant_id === null && voidLine.away_entrant_id === null &&
      applied.status === 200 && deadLines.length === 3 && deadLines.every((f) => !placedLine(f)) &&
      // the positive pair: BUILD did place real lines, none of them a dead one
      slotted.length > 0 && slotted.every((f) => !ref.has(f.ext_key ?? ""));
    w6Check(
      "w6 RB6-B1..B4: a double elimination of five stores the reference's four draw marks over LB 1.1, 1.2 (void) and 2.2, and BUILD gives those lines no time and no court" +
        (ok ? "" : ` — generate ${ko.generated?.status}, lines ${lines.length}, ref ${JSON.stringify([...ref])}, marksOk ${marksOk} total ${totalMarks}, void ${voidKey} ${voidLine?.status} ${JSON.stringify(voidLine?.outcome)} ${voidLine?.home_entrant_id}/${voidLine?.away_entrant_id}, apply ${applied.status} ${JSON.stringify(applied.json).slice(0, 160)}, dead placed ${JSON.stringify(deadLines.filter(placedLine).map((f) => f.ext_key))}, slotted ${slotted.length}`),
      ok,
    );
  }

  // Check 2 (T4; RB6-B1 "a field that fills its frame has no bye"): eight seeded — the NAMED empty case. The reference lists no dead line, so the
  // draw stores no mark and no void line (a guard that marked everything, or nothing, would show here against check 1's positive).
  {
    const ko = await de("Full frame", 8);
    const ref = refDead(8);
    const lines = await ko.fixtures();
    const ok =
      ko.generated?.status === 200 && ref.size === 0 && lines.length === 14 && lines.every((f) => marks(f) === 0) && lines.every((f) => f.status !== "abandoned");
    w6Check(
      "w6 RB6-B1: a double elimination of eight (a full frame, no dead seat) stores no draw mark and no void line" +
        (ok ? "" : ` — generate ${ko.generated?.status}, ref ${ref.size}, lines ${lines.length}, marked ${JSON.stringify(lines.filter((f) => marks(f) > 0).map((f) => f.ext_key))}, abandoned ${JSON.stringify(lines.filter((f) => f.status === "abandoned").map((f) => f.ext_key))}`),
      ok,
    );
  }

  // ─── Check 3 (T5; RB6-B3, B4; Review Focus 5): a FED double elimination's draw row ──────────────────────────────────────────────────────────
  // A league of six feeds a double elimination of its top five (timing: setup — drawn on day one over synthetic seats). Expected: the four dead seats
  // are marked already (the reference's n=5), the desk owes the draw until the seed proposal is confirmed, and after the confirm it owes none, the
  // marks are unchanged and every one of the five qualifiers sits on a line.
  {
    const divId = await division("Fed draw");
    await v1(
      owner,
      `/api/v1/divisions/${divId}/entrants`,
      "POST",
      Array.from({ length: 6 }, (_, i) => ({ kind: "individual", display_name: `Fed draw P${i + 1} ${tag}`, seed: i + 1 })),
    );
    const seedOf = new Map(
      (v1data<Entrant[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/entrants`)) ?? []).map((e) => [e.id, e.seed ?? 0]),
    );
    const leagueId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: {} }),
    )?.id;
    const finalsId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", {
        seq: 2,
        kind: "double_elim",
        name: "Finals",
        // Stated, not defaulted (T9 made a created stage store the reset ON, which adds a 15th line): this check counts the bracket's 14 lines and their marks.
        config: { bracketReset: false },
        progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 5 }] }], placement: "rank_order", timing: "setup" },
      }),
    )?.id;
    const leagueGen = await v1(owner, `/api/v1/stages/${leagueId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${divId}/start`, "POST");
    const finalsGen = await v1(owner, `/api/v1/stages/${finalsId}/generate`, "POST");
    const rows = async (stageId: string | undefined) =>
      (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    // The better (lower) seed wins every league match, so the table is E1 > E2 > ... > E6 and the top five qualify.
    let played = 0;
    for (const f of await rows(leagueId)) {
      const homeBetter = (seedOf.get(f.home_entrant_id ?? "") ?? 99) < (seedOf.get(f.away_entrant_id ?? "") ?? 99);
      await appendScoreEvent(owner, f.id, "core.start", {});
      await appendScoreEvent(owner, f.id, "badminton.game.summary", homeBetter ? { home: 21, away: 10 } : { home: 10, away: 21 });
      const done = await appendScoreEvent(owner, f.id, "badminton.game.summary", homeBetter ? { home: 21, away: 12 } : { home: 12, away: 21 });
      if (done.status < 300) played++;
    }
    const dayOne = await rows(finalsId);
    const marksDayOne = dayOne.reduce((s, f) => s + marks(f), 0);
    const completed = await v1(owner, `/api/v1/stages/${leagueId}/complete`, "POST", {});
    const deskDraw = async () => {
      const desk = v1data<{ divisions?: Record<string, { needs_draw_stage?: { name: string } | null }> } | undefined>(
        await v1(owner, `/api/v1/competitions/${compId}/desk`),
      );
      return desk?.divisions?.[divId ?? ""]?.needs_draw_stage ?? null;
    };
    const owedBefore = await deskDraw();
    const proposal = v1data<{ id: string; computed: { ties: { slots: string[]; entrantIds: string[] }[] } } | undefined>(
      await v1(owner, `/api/v1/stages/${finalsId}/seed-proposal`, "POST"),
    );
    const confirmed = proposal
      ? await v1(owner, `/api/v1/stages/${finalsId}/seed-proposal/confirm`, "POST", {
          proposalId: proposal.id,
          ...(proposal.computed.ties.length > 0 ? { tiePicks: proposal.computed.ties.map((t) => ({ slots: t.slots, order: t.entrantIds })) } : {}),
        })
      : undefined;
    const owedAfter = await deskDraw();
    const seated = await rows(finalsId);
    const marksAfter = seated.reduce((s, f) => s + marks(f), 0);
    const seatedEntrants = new Set(seated.flatMap((f) => [f.home_entrant_id, f.away_entrant_id]).filter((x): x is string => x !== null));
    const ok =
      leagueGen.status === 200 && started.status === 200 && finalsGen.status === 200 && played === 15 &&
      dayOne.length === 14 && marksDayOne === refMarks(5) && refMarks(5) === 4 &&
      completed.status === 200 && owedBefore !== null && confirmed?.status === 200 && owedAfter === null &&
      marksAfter === 4 && seatedEntrants.size === 5;
    w6Check(
      "w6 RB6-B3/B4: a fed double elimination of five owes the desk's draw row until the seed proposal is confirmed, then none — marks unchanged, five qualifiers seated" +
        (ok ? "" : ` — league ${leagueGen.status}, start ${started.status}, finals ${finalsGen.status}, played ${played}, day-one lines ${dayOne.length} marks ${marksDayOne}, complete ${completed.status} ${JSON.stringify(completed.json).slice(0, 120)}, owed before ${JSON.stringify(owedBefore)}, confirm ${confirmed?.status ?? "-"} ${JSON.stringify(confirmed?.json).slice(0, 160)}, owed after ${JSON.stringify(owedAfter)}, marks after ${marksAfter}, seated ${seatedEntrants.size}`),
      ok,
    );
  }

  /** Play every playable line (the home side wins) until none is left; each result's stage status is recorded. */
  async function playOut(ko: Awaited<ReturnType<typeof de>>) {
    const statuses: string[] = [];
    for (let pass = 0; pass < 40; pass++) {
      const next = (await ko.fixtures()).find(playable);
      if (next === undefined) break;
      if (!(await homeWins(next.id))) break;
      statuses.push((await ko.stageStatus()) ?? "-");
    }
    return statuses;
  }

  // ─── Check 4 (T6; call 32): auto-progress over a stored void line ───────────────────────────────────────────────────────────────────────────
  // Five seeded Started, auto-progress on, every line played with the home side winning. Expected: the stage stays `active` after every result but
  // the last and is `complete` after it — with no manual Complete (a stored void line used to be an open line for ever). The reference names the
  // void line, and it is still unplayed and unseated at the end (the stage advanced OVER it).
  {
    const ko = await de("Auto advance", 5, { autoProgress: true, start: true });
    const voidKey = [...refDead(5)].find(([, v]) => v === 2)?.[0];
    const statuses = await playOut(ko);
    const end = await ko.fixtures();
    const voided = end.find((f) => f.ext_key === voidKey);
    const ok =
      ko.generated?.status === 200 && ko.started?.status === 200 && voidKey !== undefined && statuses.length > 1 &&
      statuses.slice(0, -1).every((s) => s === "active") && statuses.at(-1) === "complete" &&
      voided?.status === "abandoned" && voided.home_entrant_id === null && voided.away_entrant_id === null;
    w6Check(
      "w6 call 32: a double elimination of five with auto-progress on completes on its last decided result, over its stored void line, with no manual Complete" +
        (ok ? "" : ` — generate ${ko.generated?.status}, start ${ko.started?.status}, void ${voidKey}, statuses ${statuses.join(",")}, void line ${voided?.status} ${voided?.home_entrant_id}/${voided?.away_entrant_id}`),
      ok,
    );
  }

  // Check 5 (T6): the same field with auto-progress OFF. Expected: the stage holds `active` after the last result (nothing advances it), and the
  // organiser's own Complete is accepted — the void line does not refuse it (STAGE_HAS_UNDECIDED_FIXTURES names only a line somebody can still play).
  {
    const ko = await de("Manual complete", 5, { start: true });
    const statuses = await playOut(ko);
    const held = await ko.stageStatus();
    const done = await v1(owner, `/api/v1/stages/${ko.stageId}/complete`, "POST", {});
    const after = await ko.stageStatus();
    const ok =
      ko.started?.status === 200 && statuses.length > 1 && statuses.every((s) => s === "active") && held === "active" &&
      done.status === 200 && v1data<{ completed?: boolean } | undefined>(done)?.completed === true && after === "complete";
    w6Check(
      "w6 call 32: with auto-progress off the same field holds active after its last result, and Complete is accepted over the void line" +
        (ok ? "" : ` — start ${ko.started?.status}, statuses ${statuses.join(",")}, held ${held}, complete ${done.status} ${JSON.stringify(done.json).slice(0, 200)}, after ${after}`),
      ok,
    );
  }

  // ─── Check 6 (T8; RB6-P1..P3): Rebuild carries the grand final's slot by lane role ───────────────────────────────────────────────────────────
  // Four seeded and generated (six lines), each line given its own hour, the grand final alone on Court 2. A fifth entrant and a Rebuild: the draw
  // is now a frame of eight, yet the grand final is still the grand final (`gf`) and holds Court 2 at its own hour; the answer reports six kept,
  // none freed, and two unscheduled (the two new lines that take a slot and found none). Hand-worked from the lane-role rule, not read from the code.
  {
    const ko = await de("Role carry", 4);
    const before = await ko.fixtures();
    let placedOk = 0;
    let oldGf = "";
    for (const [i, f] of before.entries()) {
      const at = `2030-06-15T${String(8 + i).padStart(2, "0")}:00:00.000Z`;
      const court = f.ext_key === "gf" ? courts[1] : courts[0];
      const placed = await v1(owner, `/api/v1/fixtures/${f.id}`, "PATCH", { scheduled_at: at, venue_id: venueId, court_id: court });
      if (placed.status === 200) placedOk++;
      if (f.ext_key === "gf") oldGf = `${at}|${court}`;
    }
    const grew = await addEntrant(ko.divId, "Role carry P5", 5);
    const rebuilt = await v1(owner, `/api/v1/stages/${ko.stageId}/rebuild`, "POST");
    const slots = v1data<{ slots?: { kept: number; freed: number; unscheduled: number } } | undefined>(rebuilt)?.slots;
    const after = await ko.fixtures();
    const gf = after.filter((f) => f.ext_key === "gf");
    const newGf = gf[0] ? `${gf[0].scheduled_at === null ? "-" : new Date(gf[0].scheduled_at).toISOString()}|${gf[0].court_id ?? "-"}` : "";
    const ok =
      ko.generated?.status === 200 && before.length === 6 && placedOk === 6 && grew.status === 201 && rebuilt.status === 200 &&
      after.length === 14 && gf.length === 1 && newGf === oldGf &&
      slots?.kept === 6 && slots.freed === 0 && slots.unscheduled === 2;
    w6Check(
      "w6 RB6-P1..P3: a 4 → 5 Rebuild keeps the grand final's court and time on the grand final — 6 kept, 0 freed, 2 unscheduled" +
        (ok ? "" : ` — generate ${ko.generated?.status}, lines ${before.length}→${after.length}, placed ${placedOk}, add ${grew.status}, rebuild ${rebuilt.status} ${JSON.stringify(rebuilt.json).slice(0, 200)}, gf ${oldGf}→${newGf} (${gf.length}), slots ${JSON.stringify(slots)}`),
      ok,
    );
  }

  // ─── Check 7 (T9; RB6-L1..L4, B6): a late player takes the bye and the dead seat is re-worked ────────────────────────────────────────────────
  // Seven seeded Started in a frame of eight: one bye (seed 1's), and LB 1.1 has one dead seat (the reference's n=7). The late player plays the bye
  // holder, the line is a match again and LB 1.1 is live — the reference's set for eight is empty, so the stage ends with no mark and no void line.
  {
    const ko = await de("Late bye", 7, { start: true });
    const seed1 = (await ko.entrants()).find((e) => e.seed === 1)?.id;
    const before = await ko.fixtures();
    const byeLine = before.find((f) => f.round_no === 1 && (f.home_entrant_id === null) !== (f.away_entrant_id === null) && (f.home_entrant_id ?? f.away_entrant_id) === seed1);
    const refBefore = refDead(7);
    const marksBefore = before.reduce((s, f) => s + marks(f), 0);
    const added = await addEntrant(ko.divId, "Late bye P8");
    const late = v1data<{ id?: string; late_entry?: LateEntry } | undefined>(added);
    const after = await ko.fixtures();
    const line = after.find((f) => f.id === byeLine?.id);
    const refAfter = refDead(8);
    const ok =
      ko.started?.status === 200 && seed1 !== undefined && byeLine !== undefined &&
      refBefore.size === 1 && marksBefore === refMarks(7) && marksBefore === 1 &&
      added.status === 201 && late?.late_entry?.case === "bye" && late.late_entry.fixture_id === byeLine.id && late.late_entry.opponent_id === seed1 &&
      line !== undefined && line.status === "scheduled" && [line.home_entrant_id, line.away_entrant_id].sort().join() === [seed1, late.id].sort().join() &&
      refAfter.size === 0 && after.every((f) => marks(f) === 0) && after.every((f) => f.status !== "abandoned");
    w6Check(
      "w6 RB6-L1..L4, B6: a late player in a Started double elimination of seven plays the bye holder, and LB 1.1 goes live (no mark, no void line left)" +
        (ok ? "" : ` — start ${ko.started?.status}, seed1 ${seed1}, bye line ${byeLine?.id}, marks before ${marksBefore}, add ${added.status} ${JSON.stringify(added.json).slice(0, 200)}, line ${JSON.stringify(line).slice(0, 200)}, marks after ${after.reduce((s, f) => s + marks(f), 0)}, abandoned ${JSON.stringify(after.filter((f) => f.status === "abandoned").map((f) => f.ext_key))}`),
      ok,
    );
  }

  // ─── Checks 8 and 9 (T10; rulings 263, 271) ────────────────────────────────────────────────────────────────────────────────────────────────
  // Check 8: eight seeded Started — round 1 full. Round 1's second line loses its away player (the cascade walks it over); the next add takes that
  // seat against the line's home player, and the line is an unplayed match again (case (2): a withdrawn slot).
  {
    const ko = await de("Late slot", 8, { start: true });
    const line0 = (await ko.fixtures()).find((f) => f.ext_key === "wb-r0-i1");
    const withdrawn = line0?.away_entrant_id ? await v1(owner, `/api/v1/entrants/${line0.away_entrant_id}/withdraw`, "POST") : undefined;
    const walked = (await ko.fixtures()).find((f) => f.id === line0?.id);
    const added = await addEntrant(ko.divId, "Late slot P9");
    const late = v1data<{ id?: string; late_entry?: LateEntry } | undefined>(added);
    const line = (await ko.fixtures()).find((f) => f.id === line0?.id);
    const ok =
      ko.started?.status === 200 && line0 !== undefined && withdrawn?.status === 200 && walked?.status === "forfeited" &&
      added.status === 201 && late?.late_entry?.case === "withdrawn_slot" && late.late_entry.fixture_id === line0.id && late.late_entry.opponent_id === line0.home_entrant_id &&
      line?.home_entrant_id === line0.home_entrant_id && line?.away_entrant_id === late.id && line?.status === "scheduled";
    w6Check(
      "w6 ruling 263 case (2): after a winners'-bracket round-1 withdrawal the next late player takes that seat, and the walked-over line is a match again" +
        (ok ? "" : ` — start ${ko.started?.status}, line ${line0?.ext_key}, withdraw ${withdrawn?.status ?? "-"}, walked ${walked?.status ?? "-"}, add ${added.status} ${JSON.stringify(added.json).slice(0, 220)}, line ${JSON.stringify(line).slice(0, 200)}`),
      ok,
    );
  }

  // Check 9: eight seeded Started; round 1's first line loses its home player (walked over), who is then reinstated through PATCH — an automatic
  // arrival. Expected (ruling 271): the line is unchanged (nobody is placed by the app); one tap on the place route gives them their own seat back
  // against the same opponent, and a second tap is refused 409 KO_LATE_ENTRY_NOT_WAITING.
  {
    const ko = await de("Late wait", 8, { start: true });
    const line0 = (await ko.fixtures()).find((f) => f.ext_key === "wb-r0-i0");
    const gone = line0?.home_entrant_id ?? undefined;
    const withdrawn = gone ? await v1(owner, `/api/v1/entrants/${gone}/withdraw`, "POST") : undefined;
    const walked = (await ko.fixtures()).find((f) => f.id === line0?.id);
    const back = gone ? await v1(owner, `/api/v1/entrants/${gone}`, "PATCH", { status: "registered" }) : undefined;
    const still = (await ko.fixtures()).find((f) => f.id === line0?.id);
    const tap = await v1(owner, `/api/v1/stages/${ko.stageId}/late-entrants/${gone}/place`, "POST");
    const placed = v1data<LateEntry>(tap);
    const line = (await ko.fixtures()).find((f) => f.id === line0?.id);
    const again = await v1(owner, `/api/v1/stages/${ko.stageId}/late-entrants/${gone}/place`, "POST");
    const ok =
      ko.started?.status === 200 && line0 !== undefined && gone !== undefined && withdrawn?.status === 200 && walked?.status === "forfeited" &&
      back?.status === 200 && JSON.stringify(still) === JSON.stringify(walked) &&
      tap.status === 200 && placed?.case === "withdrawn_slot" && placed.fixture_id === line0.id && placed.opponent_id === line0.away_entrant_id &&
      line?.home_entrant_id === gone && line?.away_entrant_id === line0.away_entrant_id && line?.status === "scheduled" &&
      again.status === 409 && again.json?.error?.code === "KO_LATE_ENTRY_NOT_WAITING";
    w6Check(
      "w6 ruling 271: a reinstated player in a Started double elimination waits (nothing placed), one tap gives their own seat back, a second tap is KO_LATE_ENTRY_NOT_WAITING" +
        (ok ? "" : ` — start ${ko.started?.status}, withdraw ${withdrawn?.status ?? "-"}, walked ${walked?.status ?? "-"}, reinstate ${back?.status ?? "-"}, tap ${tap.status} ${JSON.stringify(tap.json).slice(0, 200)}, line ${JSON.stringify(line).slice(0, 200)}, again ${again.status} ${again.json?.error?.code ?? "-"}`),
      ok,
    );
  }

  // ─── Check 10 (T11; RB6-E1, E2): 0 and 1 entrants are refused by name ────────────────────────────────────────────────────────────────────────
  // Expected (rulebook): a double elimination needs at least two entrants. Generate on an empty stage and on a one-entrant stage is 422
  // DE_TOO_FEW_ENTRANTS and writes nothing; Start with one entrant answers the same code and the division stays in setup; the positive pair:
  // two entrants generate (n=2 is the smallest draw).
  {
    const empty = await de("Empty", 0, { generate: false });
    const genEmpty = await v1(owner, `/api/v1/stages/${empty.stageId}/generate`, "POST");
    const one = await de("Single", 1, { generate: false });
    const genOne = await v1(owner, `/api/v1/stages/${one.stageId}/generate`, "POST");
    const startOne = await v1(owner, `/api/v1/divisions/${one.divId}/start`, "POST");
    const divOne = v1data<{ status?: string } | undefined>(await v1(owner, `/api/v1/divisions/${one.divId}`));
    const two = await de("Pair", 2);
    const ok =
      genEmpty.status === 422 && genEmpty.json?.error?.code === "DE_TOO_FEW_ENTRANTS" && (await empty.fixtures()).length === 0 &&
      genOne.status === 422 && genOne.json?.error?.code === "DE_TOO_FEW_ENTRANTS" && (await one.fixtures()).length === 0 &&
      startOne.status === 422 && startOne.json?.error?.code === "DE_TOO_FEW_ENTRANTS" && divOne?.status === "setup" &&
      two.generated?.status === 200 && (await two.fixtures()).length > 0;
    w6Check(
      "w6 RB6-E1/E2: a double elimination of 0 or 1 entrants is refused 422 DE_TOO_FEW_ENTRANTS at Generate and Start and writes nothing; two entrants generate" +
        (ok ? "" : ` — empty ${genEmpty.status} ${genEmpty.json?.error?.code}, one ${genOne.status} ${genOne.json?.error?.code}, start ${startOne.status} ${startOne.json?.error?.code}, division ${divOne?.status}, pair ${two.generated?.status}`),
      ok,
    );
  }

  // ─── Checks 11, 12 and 13 (T12; MB-007, MB-010): Generate reconciles a drawn bracket ─────────────────────────────────────────────────────────
  type Reconcile = { kind?: string; placed?: string[]; vacated?: string[]; slots?: { kept: number; freed: number; unscheduled: number } } | undefined;
  const reconcileOf = (res: Awaited<ReturnType<typeof v1>>) => v1data<{ reconcile?: Reconcile } | undefined>(res)?.reconcile;
  const idsOf = (lines: Fx[]) => lines.map((f) => f.id).sort().join();

  // Check 11: five drawn (a frame of eight), a sixth entrant, Generate. Expected: `in_place`, the newcomer placed, no line inserted or deleted, and
  // the stored draw equals the reference's n=6 (LB 1.1 and 1.2 one dead seat each; LB 2.2 live again).
  {
    const ko = await de("Reconcile in place", 5);
    const before = await ko.fixtures();
    const added = await addEntrant(ko.divId, "Reconcile P6", 6);
    const newcomer = v1data<{ id?: string } | undefined>(added)?.id;
    const gen = await v1(owner, `/api/v1/stages/${ko.stageId}/generate`, "POST");
    const rec = reconcileOf(gen);
    const after = await ko.fixtures();
    const ref = refDead(6);
    const marksOk = after.every((f) => marks(f) === (ref.get(f.ext_key ?? "") ?? 0));
    const ok =
      ko.generated?.status === 200 && before.length === 14 && added.status === 201 && gen.status === 200 &&
      rec?.kind === "in_place" && rec.placed?.length === 1 && rec.placed[0] === newcomer && idsOf(after) === idsOf(before) &&
      ref.size === 2 && marksOk && after.reduce((s, f) => s + marks(f), 0) === refMarks(6) &&
      after.some((f) => f.home_entrant_id === newcomer || f.away_entrant_id === newcomer);
    w6Check(
      "w6 MB-007: Generate over a drawn double elimination of five with a sixth entrant is `in_place` — the newcomer takes a bye, no line moves, the marks are the reference's for six" +
        (ok ? "" : ` — generate ${ko.generated?.status}, add ${added.status}, generate ${gen.status} ${JSON.stringify(gen.json).slice(0, 240)}, same ids ${idsOf(after) === idsOf(before)}, marksOk ${marksOk}, marks ${after.reduce((s, f) => s + marks(f), 0)}`),
      ok,
    );
  }

  // Check 12: four drawn (a frame of four), a fifth entrant crosses the frame. Expected: `regenerated`, the bracket is the fresh draw of five
  // (fourteen lines, the reference's four marks), the carried slots reported.
  {
    const ko = await de("Reconcile redraw", 4);
    const before = await ko.fixtures();
    const added = await addEntrant(ko.divId, "Reconcile P5", 5);
    const gen = await v1(owner, `/api/v1/stages/${ko.stageId}/generate`, "POST");
    const rec = reconcileOf(gen);
    const after = await ko.fixtures();
    const ref = refDead(5);
    const ok =
      ko.generated?.status === 200 && before.length === 6 && added.status === 201 && gen.status === 200 &&
      rec?.kind === "regenerated" && rec.slots !== undefined && after.length === 14 &&
      after.every((f) => marks(f) === (ref.get(f.ext_key ?? "") ?? 0)) && after.reduce((s, f) => s + marks(f), 0) === refMarks(5);
    w6Check(
      "w6 MB-007: Generate over a drawn double elimination of four with a fifth entrant is `regenerated` — the fresh draw of five, fourteen lines, the reference's four marks" +
        (ok ? "" : ` — generate ${ko.generated?.status}, add ${added.status}, generate ${gen.status} ${JSON.stringify(gen.json).slice(0, 240)}, lines ${before.length}→${after.length}, marks ${after.reduce((s, f) => s + marks(f), 0)}`),
      ok,
    );
  }

  // Check 13: Generate again is the named noop (over its OWN five + sixth entrant, drawn in place and then asked a second time, so a failure of
  // check 11's setup cannot turn this half into a pass or a silent undefined); and on a STARTED double elimination a withdrawal then Generate is a
  // `noop` too — MB-010: it used to answer 500 (the bye-award bulk UPDATE would strand a label).
  {
    const twice = await de("Reconcile twice", 5);
    await addEntrant(twice.divId, "Twice P6", 6);
    const first = await v1(owner, `/api/v1/stages/${twice.stageId}/generate`, "POST");
    const second = await v1(owner, `/api/v1/stages/${twice.stageId}/generate`, "POST");
    const recSecond = reconcileOf(second);
    const ko = await de("Reconcile started", 4, { start: true });
    const before = await ko.fixtures();
    const leaver = (await ko.entrants()).find((e) => e.seed === 4)?.id;
    const withdrawn = leaver ? await v1(owner, `/api/v1/entrants/${leaver}/withdraw`, "POST") : undefined;
    const afterWd = await ko.fixtures();
    const gen = await v1(owner, `/api/v1/stages/${ko.stageId}/generate`, "POST");
    const rec = reconcileOf(gen);
    const afterGen = await ko.fixtures();
    const ok =
      first.status === 200 && reconcileOf(first)?.kind === "in_place" && second.status === 200 && recSecond?.kind === "noop" && recSecond.placed?.length === 0 &&
      ko.started?.status === 200 && before.length === 6 && withdrawn?.status === 200 &&
      gen.status === 200 && rec?.kind === "noop" && JSON.stringify(afterGen) === JSON.stringify(afterWd);
    w6Check(
      "w6 MB-010: a second Generate is the named noop, and Generate on a Started double elimination after a withdrawal is a noop (200, nothing written), not a 500" +
        (ok ? "" : ` — first ${first.status}, second ${second.status} ${JSON.stringify(second.json).slice(0, 200)}, start ${ko.started?.status}, withdraw ${withdrawn?.status ?? "-"}, generate ${gen.status} ${JSON.stringify(gen.json).slice(0, 240)}, unchanged ${JSON.stringify(afterGen) === JSON.stringify(afterWd)}`),
      ok,
    );
  }

  // ─── Check 14 (T12b; RB6 call 18): Start on a drawn bracket whose roster crossed its frame ─────────────────────────────────────────────────────
  // Four drawn, a fifth entrant (frame four → eight): Start is refused 409 KO_START_NEEDS_UPDATE_DRAW and the division stays in setup; Update draw
  // (the same Generate) redraws once; the same Start then passes.
  {
    const ko = await de("Start needs draw", 4);
    const added = await addEntrant(ko.divId, "Start needs draw P5", 5);
    const refused = await v1(owner, `/api/v1/divisions/${ko.divId}/start`, "POST");
    const stillSetup = v1data<{ status?: string } | undefined>(await v1(owner, `/api/v1/divisions/${ko.divId}`))?.status;
    const redraw = await v1(owner, `/api/v1/stages/${ko.stageId}/generate`, "POST");
    const passed = await v1(owner, `/api/v1/divisions/${ko.divId}/start`, "POST");
    const after = await ko.fixtures();
    const ok =
      ko.generated?.status === 200 && added.status === 201 &&
      refused.status === 409 && refused.json?.error?.code === "KO_START_NEEDS_UPDATE_DRAW" && stillSetup === "setup" &&
      redraw.status === 200 && reconcileOf(redraw)?.kind === "regenerated" && passed.status === 200 && after.length === 14;
    w6Check(
      "w6 RB6 Start: Start on a four with a fifth entrant is refused 409 KO_START_NEEDS_UPDATE_DRAW (division stays in setup); after Update draw the same Start passes" +
        (ok ? "" : ` — add ${added.status}, start ${refused.status} ${refused.json?.error?.code}, division ${stillSetup}, redraw ${redraw.status} ${JSON.stringify(reconcileOf(redraw))?.slice(0, 120)}, start ${passed.status} ${JSON.stringify(passed.json).slice(0, 160)}, lines ${after.length}`),
      ok,
    );
  }

  // ─── Check 15 (app B T3; RB6-R3, X-FR-7, X-FR-9; ST-G33): an 8-draw's public standings hold two at 5th and two at 7th ───────────────────────────
  // A public competition, an 8-draw played out (the home side wins every line), completed. The places are the reference's over the exits the stored
  // losers'-bracket lines show (`lb-r{k}-i{j}` is LB round k + 1; the grand final names the champion and the runner-up).
  {
    const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
    const org = orgs.find((o) => o.id === orgId);
    const comp = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 Double Elim B places ${tag}`, visibility: "public" }),
    );
    const div = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${comp?.id}/divisions`, "POST", { name: "Places 8", sport_key: "badminton", variant_key: "bwf", config: {} }),
    );
    const added = await v1(
      owner,
      `/api/v1/divisions/${div?.id}/entrants`,
      "POST",
      Array.from({ length: 8 }, (_, i) => ({ kind: "individual", display_name: `Places 8 P${i + 1} ${tag}`, seed: i + 1 })),
    );
    const stageId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${div?.id}/stages`, "POST", { seq: 1, kind: "double_elim", name: "Places 8", config: { bracketReset: false } }),
    )?.id;
    const generated = await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${div?.id}/start`, "POST");
    const lines = async () => (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    let played = 0;
    for (let pass = 0; pass < 40; pass++) {
      const next = (await lines()).find(playable);
      if (next === undefined) break;
      if (await homeWins(next.id)) played++;
    }
    const completed = await v1(owner, `/api/v1/stages/${stageId}/complete`, "POST");
    const rows = await lines();
    const outcomeOf = (f: Fx) => f.outcome as { winner?: string; loser?: string } | null | undefined;
    const grand = rows.find((f) => f.ext_key === "gf" && f.status === "decided");
    const exits = rows
      .filter((f) => /^lb-r\d+-i\d+$/.test(f.ext_key ?? "") && f.status === "decided")
      .map((f) => ({ entrantId: outcomeOf(f)?.loser ?? "", lbRound: Number(/^lb-r(\d+)-/.exec(f.ext_key ?? "")?.[1]) + 1 }));
    const want =
      grand && outcomeOf(grand)?.winner && outcomeOf(grand)?.loser
        ? placesRB6({ title: { kind: "champion", champion: outcomeOf(grand)!.winner!, runnerUp: outcomeOf(grand)!.loser! }, exits })
        : undefined;
    const pub = v1data<{ standings?: { stage_id: string; rows: { entrantId: string; rank: number | null }[] }[] } | undefined>(
      await v1(newSession(), `/api/v1/public/orgs/${org?.slug}/competitions/${comp?.slug}/divisions/${div?.slug}/standings`),
    );
    const table = pub?.standings?.find((s) => s.stage_id === stageId)?.rows ?? [];
    const ranks = table.map((r) => r.rank).sort((a, b) => (a ?? 99) - (b ?? 99));
    const ok =
      added.status === 201 && generated.status === 200 && started.status === 200 && played === 14 && completed.status === 200 && want !== undefined &&
      table.length === 8 && table.every((r) => r.rank === want.get(r.entrantId)) &&
      JSON.stringify(ranks) === JSON.stringify([1, 2, 3, 4, 5, 5, 7, 7]);
    w6Check(
      "w6 RB6-R3 X-FR-7: a finished 8-draw's public standings hold the rulebook's places, two entrants at 5th and two at 7th, none nulled" +
        (ok ? "" : ` — played ${played}, complete ${completed.status}, rows ${table.length}, ranks ${JSON.stringify(ranks)}`),
      ok,
    );
  }

  // ─── Check 16 (app B T4; X-DE-13, X-DE-1; RB6-F1..F4, F10): a no-show on WB 1.1 drops, a withdrawal does not ───────────────────────────────────────
  // A four, started. The organiser walks WB 1.1 over against its away side (reason `walkover`, the one loss): that entrant holds a seat in LB 1.1 and
  // is NOT out. The four is then played out and completed: the public standings' places are the reference's (`placesRB6`) over the exits the stored
  // losers' lines show, and the no-show plays on, so its place is the rulebook's for the round it left in, never "out at WB round 1". (The withdrawal
  // half, which never drops, is `double-elim-forfeit.test.ts`'s, where the entrant's status can be set without a second competition.)
  {
    const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
    const org = orgs.find((o) => o.id === orgId);
    const comp = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 Double Elim B no-show ${tag}`, visibility: "public" }),
    );
    const div = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${comp?.id}/divisions`, "POST", { name: "No-show 4", sport_key: "badminton", variant_key: "bwf", config: {} }),
    );
    await v1(
      owner,
      `/api/v1/divisions/${div?.id}/entrants`,
      "POST",
      Array.from({ length: 4 }, (_, i) => ({ kind: "individual", display_name: `No-show 4 P${i + 1} ${tag}`, seed: i + 1 })),
    );
    const stageId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${div?.id}/stages`, "POST", { seq: 1, kind: "double_elim", name: "No-show 4", config: { bracketReset: false } }),
    )?.id;
    await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${div?.id}/start`, "POST");
    const lines = async () => (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    const before = await lines();
    const wb11 = before.find((f) => f.ext_key === "wb-r0-i0");
    const absent = wb11?.away_entrant_id ?? "";
    const walked = await appendScoreEvent(owner, wb11?.id ?? "", "core.forfeit", { by: absent, reason: "walkover" });
    const mid = await lines();
    const lb11 = mid.find((f) => f.ext_key === "lb-r0-i0");
    const seated = lb11?.home_entrant_id === absent || lb11?.away_entrant_id === absent;
    let played = 0;
    for (let pass = 0; pass < 40; pass++) {
      const next = (await lines()).find(playable);
      if (next === undefined) break;
      if (await homeWins(next.id)) played++;
    }
    const completed = await v1(owner, `/api/v1/stages/${stageId}/complete`, "POST");
    const rows = await lines();
    const outcomeOf = (f: Fx) => f.outcome as { winner?: string; loser?: string } | null | undefined;
    const grand = rows.find((f) => f.ext_key === "gf" && f.outcome != null);
    const exits = rows
      .filter((f) => /^lb-r\d+-i\d+$/.test(f.ext_key ?? "") && typeof outcomeOf(f)?.loser === "string")
      .map((f) => ({ entrantId: outcomeOf(f)?.loser ?? "", lbRound: Number(/^lb-r(\d+)-/.exec(f.ext_key ?? "")?.[1]) + 1 }));
    const want =
      grand && outcomeOf(grand)?.winner && outcomeOf(grand)?.loser
        ? placesRB6({ title: { kind: "champion", champion: outcomeOf(grand)!.winner!, runnerUp: outcomeOf(grand)!.loser! }, exits })
        : undefined;
    const pub = v1data<{ standings?: { stage_id: string; rows: { entrantId: string; rank: number | null }[] }[] } | undefined>(
      await v1(newSession(), `/api/v1/public/orgs/${org?.slug}/competitions/${comp?.slug}/divisions/${div?.slug}/standings`),
    );
    const table = pub?.standings?.find((s) => s.stage_id === stageId)?.rows ?? [];
    const ok =
      started.status === 200 && wb11 !== undefined && absent !== "" && walked.status < 300 && lb11 !== undefined && seated &&
      completed.status === 200 && want !== undefined && played > 0 && table.length === 4 && table.every((r) => r.rank === want.get(r.entrantId)) &&
      want.get(absent) !== undefined;
    w6Check(
      "w6 X-DE-13: a walkover on WB 1.1 seats the absent side in LB 1.1 (one loss), it plays on, and the finished four's public places are the rulebook's" +
        (ok ? "" : ` — start ${started.status}, walkover ${walked.status}, seated ${seated}, played ${played}, complete ${completed.status}, rows ${table.length}, absent place ${want?.get(absent)}`),
      ok,
    );
  }

  // ─── Checks 17 and 18 (app B T5; X-DE-11, X-DE-12; RB6-G6, G7, G11): the reset is played only when the losers' champion wins GF1 ─────────────────
  // A four with the reset on. Every line but the grand final and the reset is won by the home side; GF1 is won by the side the case asks for, found by
  // identity: the winners' champion is the winner of the highest winners'-lane line, the losers' champion the winner of the highest losers'-lane line.
  /** A public four with the reset on, started, every line before the grand final won by the home side: the two finalists are found by identity (the winners' champion
   *  is the winner of the highest winners'-lane line, the losers' champion of the highest losers'-lane line), never by which seat is home. GF1 is not yet scored. */
  async function toGrandFinal(label: string) {
    const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
    const org = orgs.find((o) => o.id === orgId);
    const comp = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W6 Double Elim B reset ${label} ${tag}`, visibility: "public" }),
    );
    const div = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${comp?.id}/divisions`, "POST", { name: label, sport_key: "badminton", variant_key: "bwf", config: {} }),
    );
    await v1(
      owner,
      `/api/v1/divisions/${div?.id}/entrants`,
      "POST",
      Array.from({ length: 4 }, (_, i) => ({ kind: "individual", display_name: `${label} P${i + 1} ${tag}`, seed: i + 1 })),
    );
    const stageId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/divisions/${div?.id}/stages`, "POST", { seq: 1, kind: "double_elim", name: label, config: { bracketReset: true } }),
    )?.id;
    await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${div?.id}/start`, "POST");
    const lines = async () => (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    const isGfOrReset = (f: Fx) => f.ext_key === "gf" || f.ext_key === "gf-reset";
    for (let pass = 0; pass < 40; pass++) {
      const next = (await lines()).find((f) => playable(f) && !isGfOrReset(f));
      if (next === undefined) break;
      await homeWins(next.id);
    }
    const before = await lines();
    const winnerOf = (f: Fx | undefined) => (f?.outcome as { winner?: string } | null | undefined)?.winner ?? "";
    const laneFinal = (prefix: string) => before.filter((f) => f.ext_key?.startsWith(prefix)).sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0];
    const wbChampion = winnerOf(laneFinal("wb-"));
    const lbChampion = winnerOf(laneFinal("lb-"));
    const gf = before.find((f) => f.ext_key === "gf");
    return { org, comp, div, stageId, started, lines, wbChampion, lbChampion, gf };
  }
  async function resetRun(label: string, losersChampionWins: boolean) {
    const { org, comp, div, stageId, started, lines, wbChampion, lbChampion, gf } = await toGrandFinal(label);
    // GF1 is won by the side the case asks for: the home seat's own win is `homeWins`; otherwise the away side wins it.
    const wanted = losersChampionWins ? lbChampion : wbChampion;
    const gfScored = gf === undefined ? false : await (async () => {
      await appendScoreEvent(owner, gf.id, "core.start", {});
      const home = gf.home_entrant_id === wanted;
      await appendScoreEvent(owner, gf.id, "badminton.game.summary", home ? { home: 21, away: 10 } : { home: 10, away: 21 });
      const last = await appendScoreEvent(owner, gf.id, "badminton.game.summary", home ? { home: 21, away: 12 } : { home: 12, away: 21 });
      return last.status < 300;
    })();
    const afterGf = await lines();
    const reset = afterGf.find((f) => f.ext_key === "gf-reset");
    const completeAsk = v1data<{ completed?: boolean } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/complete`, "POST"));
    return { org, comp, div, stageId, started, lines, wbChampion, lbChampion, wanted, gfScored, reset, completeAsk };
  }
  const publicRows = async (r: Awaited<ReturnType<typeof resetRun>>) => {
    const pub = v1data<{ standings?: { stage_id: string; rows: { entrantId: string; rank: number | null }[] }[] } | undefined>(
      await v1(newSession(), `/api/v1/public/orgs/${r.org?.slug}/competitions/${r.comp?.slug}/divisions/${r.div?.slug}/standings`),
    );
    return pub?.standings?.find((s) => s.stage_id === r.stageId)?.rows ?? [];
  };

  // Check 17: the losers' champion wins GF1. Expected: the reset is owed - scheduled, both finalists seated (the two champions), the stage still
  // active, and Complete answered not-completed; the reset is played (home wins), Complete then completes, and the public standings rank its winner 1st.
  {
    const r = await resetRun("Reset earned", true);
    const seated = [r.reset?.home_entrant_id, r.reset?.away_entrant_id].filter((x): x is string => typeof x === "string").sort();
    const owedOk =
      r.started.status === 200 && r.gfScored && r.reset?.status === "scheduled" && JSON.stringify(seated) === JSON.stringify([r.lbChampion, r.wbChampion].sort()) &&
      r.completeAsk?.completed === false;
    const played = r.reset === undefined ? false : await homeWins(r.reset.id);
    const done = await v1(owner, `/api/v1/stages/${r.stageId}/complete`, "POST");
    const resetAfter = (await r.lines()).find((f) => f.ext_key === "gf-reset");
    const champion = (resetAfter?.outcome as { winner?: string } | null | undefined)?.winner ?? "";
    const table = await publicRows(r);
    const ok =
      owedOk && played && done.status === 200 && (v1data<{ completed?: boolean } | undefined>(done))?.completed === true && champion !== "" &&
      table.find((t) => t.rank === 1)?.entrantId === champion && table.length === 4;
    w6Check(
      "w6 X-DE-11 RB6-G11: the losers' champion wins the first final - the reset is owed and seated, Complete waits for it, and its winner is the public champion" +
        (ok ? "" : ` — start ${r.started.status}, gf ${r.gfScored}, reset ${r.reset?.status} seats ${JSON.stringify(seated)}, ask ${JSON.stringify(r.completeAsk)}, played ${played}, complete ${done.status}, rows ${table.length}`),
      ok,
    );
  }

  // Check 18: the winners' champion wins GF1. Expected: the reset is the stored void line (abandoned, no outcome, no seat, no event), nothing is owed,
  // the very first Complete ends the stage, and the public standings rank GF1's winner 1st.
  {
    const r = await resetRun("Reset not earned", false);
    const table = await publicRows(r);
    const gf = (await r.lines()).find((f) => f.ext_key === "gf");
    const gfWinner = (gf?.outcome as { winner?: string } | null | undefined)?.winner ?? "";
    const ok =
      r.started.status === 200 && r.gfScored && gfWinner === r.wbChampion && r.reset?.status === "abandoned" && r.reset.outcome == null &&
      r.reset.home_entrant_id === null && r.reset.away_entrant_id === null && r.completeAsk?.completed === true &&
      table.length === 4 && table.find((t) => t.rank === 1)?.entrantId === gfWinner;
    w6Check(
      "w6 X-DE-11 RB6-G6: the winners' champion wins the first final - the reset is the stored void line, the first Complete ends the stage, and GF1's winner is the public champion" +
        (ok ? "" : ` — start ${r.started.status}, gf ${r.gfScored}, winner ${gfWinner === r.wbChampion}, reset ${r.reset?.status}, ask ${JSON.stringify(r.completeAsk)}, rows ${table.length}`),
      ok,
    );
  }

  // Check 19 (app B T6; X-CH-9, X-DE-11): the LIVE division page's title banner (`divisionTitle` over `getPublicDivision`'s fixtures, which still carry the stored void
  // reset - the surface that read the reset off GF1's seats) follows the stored reset row. Two shapes the old reading got wrong, both brought about through the real
  // Withdraw door on a four with the reset on, GF1 unplayed: (a) BOTH finalists withdraw - GF1 is the stored double walkover, the reset behind it the void line, and the page
  // says the title is vacant (it withheld the banner: a vacant GF1 has no winner, so the void reset read as owed); (b) the WINNERS' champion withdraws - GF1 is awarded to the
  // losers' champion (the AWAY seat), and the page crowns them (it withheld the banner: the winner is not GF1's home entrant, so the void reset read as owed). The
  // expected champion is the losers' champion found by identity before the withdrawal, never read off the page. A fresh division is read once, in its final state
  // (a page read is cached), polled for a bounded 10 s as `hubKnockout` does.
  {
    const livePage = async (r: Awaited<ReturnType<typeof toGrandFinal>>, ready: (body: string) => boolean) => {
      let page = await html(newSession(), `/live/${r.org?.slug}/${r.comp?.slug}/${r.div?.slug}`);
      for (let tries = 0; tries < 20 && page.status === 200 && !ready(page.body); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        page = await html(newSession(), `/live/${r.org?.slug}/${r.comp?.slug}/${r.div?.slug}`);
      }
      return page;
    };
    const nameOf = async (r: Awaited<ReturnType<typeof toGrandFinal>>, entrantId: string) =>
      (v1data<{ id: string; display_name: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${r.div?.id}/entrants`)) ?? []).find((e) => e.id === entrantId)?.display_name ?? "";
    const VACANT = 'data-testid="division-title-vacant"';
    const CHAMPION = 'data-testid="division-title-champion"';
    /** The banner's own markup, to its own closing tag (the Tabs right after it name the finalists too), never a name that happens to appear elsewhere on the page. */
    const bannerOf = (body: string) => divWithTestId(body, "division-title-champion");

    const both = await toGrandFinal("Title vacant");
    const bothOut = [await v1(owner, `/api/v1/entrants/${both.wbChampion}/withdraw`, "POST"), await v1(owner, `/api/v1/entrants/${both.lbChampion}/withdraw`, "POST")];
    const gfBoth = (await both.lines()).find((f) => f.ext_key === "gf");
    const resetBoth = (await both.lines()).find((f) => f.ext_key === "gf-reset");
    const vacantPage = await livePage(both, (b) => b.includes(VACANT));

    const one = await toGrandFinal("Title walkover");
    const oneOut = await v1(owner, `/api/v1/entrants/${one.wbChampion}/withdraw`, "POST");
    const lbName = await nameOf(one, one.lbChampion);
    const wbName = await nameOf(one, one.wbChampion);
    const walkoverPage = await livePage(one, (b) => b.includes(CHAMPION));

    const ok =
      both.started.status === 200 && bothOut.every((x) => x.status === 200) && gfBoth?.status === "forfeited" && resetBoth?.status === "abandoned" &&
      vacantPage.status === 200 && vacantPage.body.includes(VACANT) && !vacantPage.body.includes(CHAMPION) &&
      one.started.status === 200 && oneOut.status === 200 && lbName !== "" && wbName !== "" && lbName !== wbName && walkoverPage.status === 200 &&
      bannerOf(walkoverPage.body).includes(lbName) && !bannerOf(walkoverPage.body).includes(wbName) && !walkoverPage.body.includes(VACANT);
    w6Check(
      "w6 X-CH-9: the live division page says the title is vacant when both finalists withdraw before the grand final, and crowns the losers' champion when the winners' champion withdraws" +
        (ok ? "" : ` — start ${both.started.status}/${one.started.status}, withdraws ${bothOut.map((x) => x.status).join(",")}/${oneOut.status}, gf ${gfBoth?.status}, reset ${resetBoth?.status}, vacant page ${vacantPage.status} (vacant ${vacantPage.body.includes(VACANT)}, champion ${vacantPage.body.includes(CHAMPION)}), walkover page ${walkoverPage.status} (banner names the LB champion ${bannerOf(walkoverPage.body).includes(lbName)}, the WB champion ${bannerOf(walkoverPage.body).includes(wbName)})`),
      ok,
    );
  }

  // Check 20 (app B T8; X-CH-10, RB6-C5): joint winners on the grand final, then on an earned reset, declared and undone through POST/DELETE /fixtures/{id}/joint-winners.
  // The expected places are the reference's for a joint title over the exits read from the stored losers'-lane lines (nobody 2nd), the expected reset forms are the
  // rulebook's (void and unseated behind a ruled GF1; seated and open when owed), never what the app answered.
  {
    type Row = { entrantId: string; rank: number | null };
    const places = async (r: Pick<Awaited<ReturnType<typeof toGrandFinal>>, "org" | "comp" | "div" | "stageId" | "lines">, winners: [string, string]) => {
      const rows = await r.lines();
      const outcomeOf = (f: Fx) => f.outcome as { loser?: string } | null | undefined;
      const exits = rows
        .filter((f) => /^lb-r\d+-i\d+$/.test(f.ext_key ?? "") && f.status === "decided")
        .map((f) => ({ entrantId: outcomeOf(f)?.loser ?? "", lbRound: Number(/^lb-r(\d+)-/.exec(f.ext_key ?? "")?.[1]) + 1 }));
      const want = placesRB6({ title: { kind: "joint", winners }, exits });
      const pub = v1data<{ standings?: { stage_id: string; rows: Row[] }[] } | undefined>(
        await v1(newSession(), `/api/v1/public/orgs/${r.org?.slug}/competitions/${r.comp?.slug}/divisions/${r.div?.slug}/standings`),
      );
      const table = pub?.standings?.find((x) => x.stage_id === r.stageId)?.rows ?? [];
      return table.length === want.size && table.length > 0 && table.every((t) => t.rank === want.get(t.entrantId)) && table.filter((t) => t.rank === 1).length === 2 && !table.some((t) => t.rank === 2);
    };
    const stageStatus = async (stageId: string | undefined, divisionId: string | undefined) =>
      (v1data<{ id: string; status: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${divisionId}/stages`)) ?? []).find((x) => x.id === stageId)?.status;
    const seatsOf = (f: Fx | undefined) => [f?.home_entrant_id, f?.away_entrant_id].filter((x): x is string => typeof x === "string").sort();

    // (a) the grand final, unplayed and seated
    const a = await toGrandFinal("Joint on GF1");
    const gfA = a.gf;
    const declaredA = gfA === undefined ? undefined : await v1(owner, `/api/v1/fixtures/${gfA.id}/joint-winners`, "POST");
    const afterA = await a.lines();
    const gfAfterA = afterA.find((f) => f.ext_key === "gf");
    const resetAfterA = afterA.find((f) => f.ext_key === "gf-reset");
    const completeA = await stageStatus(a.stageId, a.div?.id);
    const placesA = await places(a, [a.wbChampion, a.lbChampion]);
    const undoneA = gfA === undefined ? undefined : await v1(owner, `/api/v1/fixtures/${gfA.id}/joint-winners`, "DELETE");
    const reopenedA = await a.lines();
    const gfReopened = reopenedA.find((f) => f.ext_key === "gf");
    const resetReopened = reopenedA.find((f) => f.ext_key === "gf-reset");
    const stageAfterUndoA = await stageStatus(a.stageId, a.div?.id);

    // (b) the owed reset
    const b = await resetRun("Joint on reset", true);
    const resetB = b.reset;
    const seatedB = seatsOf(resetB);
    const declaredB = resetB === undefined ? undefined : await v1(owner, `/api/v1/fixtures/${resetB.id}/joint-winners`, "POST");
    const afterB = await b.lines();
    const gfB = afterB.find((f) => f.ext_key === "gf");
    const resetRuled = afterB.find((f) => f.ext_key === "gf-reset");
    const completeB = await stageStatus(b.stageId, b.div?.id);
    const placesB = await places(b, [b.wbChampion, b.lbChampion]);
    const undoneB = resetB === undefined ? undefined : await v1(owner, `/api/v1/fixtures/${resetB.id}/joint-winners`, "DELETE");
    const resetOwedAgain = (await b.lines()).find((f) => f.ext_key === "gf-reset");
    const stageAfterUndoB = await stageStatus(b.stageId, b.div?.id);

    const okA =
      a.started.status === 200 && gfA !== undefined && declaredA?.status === 200 && gfAfterA?.status === "decided" && gfAfterA.outcome == null &&
      resetAfterA?.status === "abandoned" && resetAfterA.outcome == null && seatsOf(resetAfterA).length === 0 && completeA === "complete" && placesA &&
      undoneA?.status === 200 && gfReopened?.status === "scheduled" && resetReopened?.status === "scheduled" && seatsOf(resetReopened).length === 0 && stageAfterUndoA === "active";
    const okB =
      b.started.status === 200 && b.gfScored && resetB?.status === "scheduled" && JSON.stringify(seatedB) === JSON.stringify([b.lbChampion, b.wbChampion].sort()) &&
      declaredB?.status === 200 && resetRuled?.status === "decided" && resetRuled.outcome == null && gfB?.status === "decided" &&
      (gfB.outcome as { winner?: string } | null | undefined)?.winner === b.lbChampion && completeB === "complete" && placesB &&
      undoneB?.status === 200 && resetOwedAgain?.status === "scheduled" && JSON.stringify(seatsOf(resetOwedAgain)) === JSON.stringify([b.lbChampion, b.wbChampion].sort()) && stageAfterUndoB === "active";
    w6Check(
      "w6 X-CH-10 RB6-C5: joint winners on the grand final (the reset is the stored void, both finalists 1st, the Undo brings back 'if needed') and on an earned reset (GF1 keeps its win, both 1st, the Undo owes the reset again)" +
        (okA && okB
          ? ""
          : ` — GF1: declare ${declaredA?.status}, gf ${gfAfterA?.status}, reset ${resetAfterA?.status}/${seatsOf(resetAfterA).length} seats, stage ${completeA}, places ${placesA}, undo ${undoneA?.status}, gf ${gfReopened?.status}, reset ${resetReopened?.status}/${seatsOf(resetReopened).length}, stage ${stageAfterUndoA}` +
            `; reset: owed ${resetB?.status}/${seatedB.length}, declare ${declaredB?.status}, reset ${resetRuled?.status}, gf ${gfB?.status}, stage ${completeB}, places ${placesB}, undo ${undoneB?.status}, reset ${resetOwedAgain?.status}/${seatsOf(resetOwedAgain).length}, stage ${stageAfterUndoB}`),
      okA && okB,
    );
  }

  // ─── App B T9 (X-DE-9 <- RB6-G1, G2, G3; owner rulings 293, 305(a), 306(a)): the grand-final reset is a STAGE SETTING ──────────────────────────────────────────
  // (1) A double elimination created over the API with NO bracketReset is stored ON ("Reset if needed") and Generate draws the reset - the default is written on create.
  // (2) The setting flips over `PATCH /stages/{id}`: OFF removes the unplayed reset row, ON puts it back, the same value writes nothing, and a stage with the first grand
  //     final decided refuses the flip by name (RESET_SETTING_LOCKED) and leaves the rows as they were.
  {
    const d = await de("Reset setting", 4, { stageConfig: {} }); // NO bracketReset key sent: the default is the thing under test
    const resetRowsOf = async () => (await d.fixtures()).filter((f) => f.ext_key === "gf-reset");
    const stageBody = async () => v1data<{ id: string; config: Record<string, unknown> }[] | undefined>(await v1(owner, `/api/v1/divisions/${d.divId}/stages`))?.find((s) => s.id === d.stageId);
    const drawn = await resetRowsOf();
    const storedOn = (await stageBody())?.config.bracketReset === true;
    w6Check(
      "w6 X-DE-9 RB6-G1: a double elimination created with no bracketReset is stored ON and Generate draws the reset (an 'if needed' line, scheduled, nobody seated)",
      d.generated?.status === 200 && storedOn && drawn.length === 1 && drawn[0]?.status === "scheduled" && drawn[0]?.home_entrant_id === null && drawn[0]?.away_entrant_id === null,
    );
    const off = await v1(owner, `/api/v1/stages/${d.stageId}`, "PATCH", { bracketReset: false });
    const afterOff = await resetRowsOf();
    const offData = v1data<{ changed?: boolean; reset_fixture_id?: string | null } | undefined>(off);
    const on = await v1(owner, `/api/v1/stages/${d.stageId}`, "PATCH", { bracketReset: true });
    const afterOn = await resetRowsOf();
    const onData = v1data<{ changed?: boolean; reset_fixture_id?: string | null } | undefined>(on);
    const same = await v1(owner, `/api/v1/stages/${d.stageId}`, "PATCH", { bracketReset: true });
    const sameData = v1data<{ changed?: boolean } | undefined>(same);
    // the first grand final decided: the division starts, every other line is won by the home side, then GF1
    const started = await v1(owner, `/api/v1/divisions/${d.divId}/start`, "POST");
    for (let pass = 0; pass < 40; pass++) {
      const next = (await d.fixtures()).find((f) => playable(f) && f.ext_key !== "gf" && f.ext_key !== "gf-reset");
      if (next === undefined) break;
      await homeWins(next.id);
    }
    const gf = (await d.fixtures()).find((f) => f.ext_key === "gf");
    const gfPlayed = gf !== undefined && playable(gf) && (await homeWins(gf.id));
    const lockedBefore = await resetRowsOf();
    const locked = await v1(owner, `/api/v1/stages/${d.stageId}`, "PATCH", { bracketReset: false });
    const lockedBody = locked.json as { error?: { code?: string } };
    const lockedAfter = await resetRowsOf();
    w6Check(
      "w6 X-DE-9 RB6-G3: the setting flips over PATCH /stages/{id} - OFF removes the unplayed reset, ON puts it back, the same value writes nothing, and once GF1 is decided the flip is RESET_SETTING_LOCKED with the rows untouched",
      off.status === 200 && offData?.changed === true && afterOff.length === 0 && on.status === 200 && onData?.changed === true && afterOn.length === 1 && onData?.reset_fixture_id === afterOn[0]?.id &&
        same.status === 200 && sameData?.changed === false && started.status === 200 && gfPlayed && locked.status === 422 && lockedBody.error?.code === "RESET_SETTING_LOCKED" &&
        lockedBefore.length === lockedAfter.length && lockedAfter.length === 1,
    );
  }

  // ─── App B T11 (X-DE-11 <- RB6-G6, G8; R24 picks 3 and 4): the PUBLIC bracket draws the reset by the form its stored row is in ──────────────────────────────
  // Three fresh divisions, each read once in its final state through the live division page (the page the public reads; `data-bracket="double-elim"` is the tree):
  // (a) GF1 unplayed - the reset is "if needed": a dashed `bracket-reset-if-needed` card and the Reset caption; (b) the winners' champion won GF1 - the reset is the stored void
  // line (abandoned, nobody seated: the premise, read back from the rows) and the tree draws NO such card and NO Reset caption; (c) the losers' champion won GF1 - the reset is
  // owed (both finalists seated): an ordinary card, still under the Reset caption, and not the "if needed" one. The three are read apart, so a page that drew one marker for all
  // of them fails two of the three.
  {
    const TREE = 'data-bracket="double-elim"';
    const IF_NEEDED = 'data-testid="bracket-reset-if-needed"';
    const CAPTION = ">Reset<";
    const bracketBody = async (r: { org?: { slug: string }; comp?: { slug: string } | undefined; div?: { slug: string } | undefined }, ready: (body: string) => boolean) => {
      const path = `/live/${r.org?.slug}/${r.comp?.slug}/${r.div?.slug}?tab=standings`;
      let page = await html(newSession(), path);
      for (let tries = 0; tries < 20 && page.status === 200 && !ready(page.body); tries++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        page = await html(newSession(), path);
      }
      return page;
    };
    const a = await toGrandFinal("Reset if needed");
    const resetA = (await a.lines()).find((f) => f.ext_key === "gf-reset");
    const b = await resetRun("Reset not needed", false);
    const c = await resetRun("Reset owed", true);
    const pageA = await bracketBody(a, (x) => x.includes(TREE));
    const pageB = await bracketBody(b, (x) => x.includes(TREE));
    const pageC = await bracketBody(c, (x) => x.includes(TREE));
    const seats = (f: Fx | undefined) => [f?.home_entrant_id, f?.away_entrant_id].filter((x) => typeof x === "string").length;
    const okIfNeeded = a.started.status === 200 && resetA?.status === "scheduled" && seats(resetA) === 0 && pageA.status === 200 && pageA.body.includes(TREE) && pageA.body.includes(IF_NEEDED) && pageA.body.includes(CAPTION);
    const okNotNeeded =
      b.started.status === 200 && b.gfScored && b.reset?.status === "abandoned" && b.reset.outcome == null && seats(b.reset) === 0 &&
      pageB.status === 200 && pageB.body.includes(TREE) && !pageB.body.includes(IF_NEEDED) && !pageB.body.includes(CAPTION);
    const okOwed =
      c.started.status === 200 && c.gfScored && c.reset?.status === "scheduled" && seats(c.reset) === 2 &&
      pageC.status === 200 && pageC.body.includes(TREE) && !pageC.body.includes(IF_NEEDED) && pageC.body.includes(CAPTION);
    w6Check(
      "w6 X-DE-11 R24: the public bracket draws the reset by its stored form - a dashed 'If needed' card under the Reset caption before GF1 is settled, nothing at all (no card, no caption) once the winners' champion won it, and an ordinary card when it is owed" +
        (okIfNeeded && okNotNeeded && okOwed
          ? ""
          : ` — if needed: reset ${resetA?.status}/${seats(resetA)} seats, page ${pageA.status}, tree ${pageA.body.includes(TREE)}, card ${pageA.body.includes(IF_NEEDED)}, caption ${pageA.body.includes(CAPTION)}` +
            `; not needed: scored ${b.gfScored}, reset ${b.reset?.status}/${seats(b.reset)} seats, page ${pageB.status}, tree ${pageB.body.includes(TREE)}, card ${pageB.body.includes(IF_NEEDED)}, caption ${pageB.body.includes(CAPTION)}` +
            `; owed: scored ${c.gfScored}, reset ${c.reset?.status}/${seats(c.reset)} seats, page ${pageC.status}, tree ${pageC.body.includes(TREE)}, card ${pageC.body.includes(IF_NEEDED)}, caption ${pageC.body.includes(CAPTION)}`),
      okIfNeeded && okNotNeeded && okOwed,
    );
  }

  check(`w6a: the W6 double elimination app-A suite ran its ${EXPECTED_CHECKS} checks (ran ${checked})`, checked > 0 && checked === EXPECTED_CHECKS);
}
