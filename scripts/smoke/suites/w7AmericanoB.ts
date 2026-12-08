// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { check, html, newSession, setPlan, signIn, tag, type V1Res, v1, v1data } from "../harness.ts";
import { foldEpochOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";

/**
 * W7a americano and mexicano, app PR B (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md)
 * — the app PR's smoke proof, over real HTTP against a live server. One counted check per task that owes one, each beside the state it proves.
 *
 * T2 (RB7-T8; engine-release §2): the ^12.0.0 bump raises the fold epoch of every sport that can hold a Time (`core.time_called`: the five
 * that declare an americano points entry), so a native client still on 11.x's table is refused rather than folding a ledger it cannot read.
 * On a started two-entrant badminton league, a phone's `core.start` sent at `foldEpochOf("badminton") - 1` (read off the engine, never typed)
 * is 426 ENGINE_OUTDATED naming the sport, the required epoch and the one sent, and writes nothing; the same write at the floor lands.
 *
 * T4 (X-AM-9; RB7-S2, S4; FX-G10): a badminton americano court decided by RALLIES (`badminton.rally`, the sport's own scorer; the stage's
 * rules shorten the match to one game through `PUT /stages/{id}/rules`, ruling 329) banks its rally points: `GET /stages/{id}/americano`
 * prints the court at the game's target (the variant's `finalSetTo`, read off the engine) to 15, and both players of each pair hold it.
 *
 * T6 (X-MX-4; RB7-L6, M2): a generic mexicano of eight, round 1 by seed - court 1 21-15, court 2 15-15 - leaves four players level at
 * places 3-6, across the court boundary. Draw next round splits that shared place by the stage's draw seed: `GET /stages/{id}/americano`
 * shows those four rows `split: true` at the one shared place 3.
 *
 * T7 (X-AM-1; RB7-A4, A9): Generate a generic americano of 8 on 2 courts for 7 rounds: `GET /stages/{id}/americano` shows 14 matches
 * (min(courts, players / 4) x rounds), 28 distinct partnerships (C(8, 2)) and nobody sitting out.
 *
 * T8 (X-AM-7; RB7-O5, O6): on a started generic americano of 8 on 2 courts for 5 rounds, round 1 played, a 9th player added through
 * `POST /divisions/{id}/entrants` is seated by a redraw of rounds 2-5 (`late_entry`: americano, joined before round 2, rounds 2-5 redrawn):
 * round 1 is the same two courts, and rounds 2-5 hold 9 distinct persons, 8 seated a round.
 *
 * T9 (X-AM-11; RB7-T1, T2, T5): a generic americano of eight set to timed rounds through `PATCH /stages/{id}` (`matchLength: "timed"`,
 * `roundMinutes: 12`) answers 200; on its in-play court 2 (5-3 on the tally) a Time (`core.time_called`) answers 201 `decided`, the
 * leading pair the winner; a Time on a game-out americano's in-play court is 422 TIME_CALLED_NOT_OFFERED `game_out`.
 *
 * T10 (RB7-S1, T5; R24 pick 2 "A"): on that timed session's other round-1 court, once started, the organiser's scorer page (the court row's
 * own `href`) offers "Call time" - its HTML holds `data-testid="pad-time-call"` (anchored on `="`, never a bare probe).
 *
 * Own fresh owner; keyless; every read and write is a v1 route, and one page read (T10). Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=w7AmericanoB runs it alone (SELECTABLE_SUITES).
 */
export async function w7AmericanoBSuite(): Promise<void> {
  // T2: 4. T4: 1. T6: 1. T7: 1. T8: 2 (fix round 1, I1: the Undo barrier). T9: 3 by label (the PATCH, the Time, the game-out refusal) and T10: 1; by position in
  // this file that is 2 + 2, because the game-out refusal (a T9 check) is written after the T10 device-link check. Total 13.
  const EXPECTED_CHECKS = 13;
  let checked = 0;
  const w7Check = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+w7b_${tag}@resend.dev`);

  // T2 / RB7-T8: the raised floor, on a sport that can now hold a Time.
  {
    const SPORT = "badminton";
    const module = builtinModules.find((m) => m.key === SPORT);
    const floor = foldEpochOf(SPORT);
    const behind = floor - 1;
    const comp = await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B ${tag}`, visibility: "private" });
    const compId = v1data<{ id: string } | undefined>(comp)?.id ?? "";
    const div = await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "W7 B epoch",
      sport_key: SPORT,
      variant_key: Object.keys(module?.variants ?? {})[0] ?? "",
      config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    });
    const divId = v1data<{ id: string } | undefined>(div)?.id ?? "";
    const ents = await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", [1, 2].map((i) => ({ kind: "individual", display_name: `W7 B ${i} ${tag}`, seed: i })));
    const stage = await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "league", name: "League" });
    const stageId = v1data<{ id: string } | undefined>(stage)?.id ?? "";
    const generated = await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${divId}/start`, "POST");
    const drawn = v1data<{ id: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/fixtures`)) ?? [];
    const fx = drawn[0]?.id ?? "";
    w7Check(
      `W7a-B T2 RB7-T8: a started two-entrant ${SPORT} league is set up (${drawn.length} fixture(s)); 12.0.0 lets ${SPORT} hold a Time and its fold epoch ${floor} is above 1`,
      module?.americano !== undefined && behind >= 1 && comp.status === 201 && div.status === 201 && ents.status === 201 && stage.status < 300 && generated.status < 300 && started.status < 300 && fx !== "",
    );
    const lastSeq = async () => v1data<{ last_seq: number } | undefined>(await v1(owner, `/api/v1/fixtures/${fx}/state`))?.last_seq;
    const write = (engine_epoch: number) => v1(owner, `/api/v1/fixtures/${fx}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {}, engine_epoch });
    const refused: V1Res = await write(behind);
    // The 426 body carries { sport, required, got } beside the code (api-v1/http.ts spreads the HttpError's extra); V1Res types only the common fields.
    const e: { code?: string; sport?: string; required?: number; got?: number } | undefined = refused.json.error;
    w7Check(
      `W7a-B T2 RB7-T8: a phone at epoch ${behind} (one below ${SPORT}'s ${floor}) is refused 426 ENGINE_OUTDATED {sport, required ${floor}, got ${behind}}`,
      refused.status === 426 && e?.code === "ENGINE_OUTDATED" && e.sport === SPORT && e.required === floor && e.got === behind,
    );
    w7Check("W7a-B T2 RB7-T8: the refusal wrote nothing (last_seq 0)", (await lastSeq()) === 0);
    const admitted = await write(floor);
    w7Check(`W7a-B T2 RB7-T8: the same write at epoch ${floor} lands (201, seq 1)`, admitted.status === 201 && v1data<{ seq: number }>(admitted).seq === 1);
  }

  // T4 / X-AM-9 RB7-S2 (FX-G10): a badminton americano court decided by rallies banks its rally points on the panel's table.
  {
    const SPORT = "badminton";
    const module = builtinModules.find((m) => m.key === SPORT);
    const variant = Object.keys(module?.variants ?? {})[0] ?? "";
    // A best-of-1 game IS the deciding game: it is played to the variant's `finalSetTo` (the engine's declaration, never typed here).
    const target = (module?.variants as Record<string, { finalSetTo?: number }> | undefined)?.[variant]?.finalSetTo ?? 0;
    const LOSER = 15;
    // Americano is a `formats.advanced` kind.
    await setPlan(who.org_id, "pro", owner);
    const compId = v1data<{ id: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B T4 ${tag}`, visibility: "private" }),
    )?.id;
    const divId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", { name: "W7 B points", sport_key: SPORT, variant_key: variant, config: {} }),
    )?.id;
    const players: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7b T4 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId
      ? v1data<{ id: string } | undefined>(
          await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 1, rounds: 3 } }),
        )?.id
      : undefined;
    const rules = stageId ? await v1(owner, `/api/v1/stages/${stageId}/rules`, "PUT", { rules: { bestOf: 1 } }) : undefined;
    const generated = stageId ? await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST") : undefined;
    const started = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    type View = { rounds?: { matches?: { fixture_id: string; team1: { entrant_id: string; score: number | null }; team2: { entrant_id: string; score: number | null } }[] }[]; leaderboard?: { person_id: string; points: number }[] };
    const view = async () => (stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/americano`)) : undefined);
    const court = (await view())?.rounds?.[0]?.matches?.[0];
    // core.start, then the game rally by rally: alternating to LOSER-LOSER, then the home pair's rest.
    const wonBy: string[] = [];
    for (let i = 0; i < LOSER; i++) wonBy.push(court?.team1.entrant_id ?? "", court?.team2.entrant_id ?? "");
    for (let i = 0; i < target - LOSER; i++) wonBy.push(court?.team1.entrant_id ?? "");
    let seq = 0;
    let writes = 0;
    if (court) {
      for (const ev of [{ type: "core.start", payload: {} }, ...wonBy.map((id) => ({ type: "badminton.rally", payload: { wonBy: id } }))]) {
        const res = await v1(owner, `/api/v1/fixtures/${court.fixture_id}/events`, "POST", { expected_seq: seq, ...ev });
        if (res.status !== 201) break;
        seq = v1data<{ seq: number }>(res).seq;
        writes++;
      }
    }
    const after = await view();
    const scored = after?.rounds?.[0]?.matches?.find((m) => m.fixture_id === court?.fixture_id);
    const points = (after?.leaderboard ?? []).map((r) => r.points).sort((a, b) => b - a);
    const ok =
      target > LOSER && entrants?.status === 201 && rules?.status === 200 && (generated?.status ?? 500) < 300 && (started?.status ?? 500) < 300 &&
      writes === 1 + target + LOSER && scored?.team1.score === target && scored?.team2.score === LOSER &&
      JSON.stringify(points) === JSON.stringify([target, target, LOSER, LOSER]);
    w7Check(
      `W7a-B T4 X-AM-9 RB7-S2: a ${SPORT} americano court decided by ${target + LOSER} rallies prints ${target}-${LOSER} on GET /stages/{id}/americano and each player banks the pair's rally points` +
        (ok ? "" : ` — target ${target}, entrants ${entrants?.status}, rules ${rules?.status}, generate ${generated?.status}, start ${started?.status}, writes ${writes}, court ${JSON.stringify([scored?.team1.score, scored?.team2.score])}, points ${JSON.stringify(points)}`),
      ok,
    );
  }

  // T6 / X-MX-4 RB7-L6: a forced boundary tie is split by the draw seed and labelled on the table.
  {
    const compId = v1data<{ id: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B T6 ${tag}`, visibility: "private" }),
    )?.id;
    // Generic in its score mode records a level 15-15 (allowDraws), which is what makes four players share one place.
    const divId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", {
        name: "W7 B order", sport_key: "generic", variant_key: "score",
        config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false },
      }),
    )?.id;
    const players: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7b T6 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId
      ? v1data<{ id: string } | undefined>(
          await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "americano", name: "Mexicano", config: { mode: "mexicano", courtCount: 2, rounds: 7 } }),
        )?.id
      : undefined;
    const generated = stageId ? await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST") : undefined;
    const started = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    type Side = { entrant_id: string; players: { person_id: string }[] };
    type View = { rounds?: { round_no: number; matches?: { fixture_id: string; court: number; team1: Side; team2: Side }[] }[]; leaderboard?: { person_id: string; place: number; shared: boolean; split: boolean }[] };
    const view = async () => (stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/americano`)) : undefined);
    const round1 = ((await view())?.rounds ?? []).find((r) => r.round_no === 1)?.matches ?? [];
    let played = 0;
    for (const [court, [home, away]] of [[1, [21, 15]], [2, [15, 15]]] as const) {
      const m = round1.find((x) => x.court === court);
      if (!m) continue;
      const s = await v1(owner, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
      const r = await v1(owner, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: home, p2Score: away } });
      if (s.status === 201 && r.status === 201) played++;
    }
    const level = (round1.find((x) => x.court === 2)?.team1.players ?? []).concat(round1.find((x) => x.court === 2)?.team2.players ?? []).map((p) => p.person_id);
    const next = stageId ? await v1(owner, `/api/v1/stages/${stageId}/next-round`, "POST") : undefined;
    const rows = (await view())?.leaderboard ?? [];
    const levelRows = rows.filter((r) => level.includes(r.person_id));
    const ok =
      entrants?.status === 201 && (generated?.status ?? 500) < 300 && (started?.status ?? 500) < 300 && played === 2 && (next?.status ?? 500) < 300 &&
      level.length === 4 && levelRows.length === 4 && levelRows.every((r) => r.split === true && r.shared === true && r.place === 3);
    w7Check(
      "W7a-B T6 X-MX-4 RB7-L6: a generic mexicano's four level players share place 3 across the court boundary; after Draw next round their rows read split: true" +
        (ok ? "" : ` — entrants ${entrants?.status}, generate ${generated?.status}, start ${started?.status}, played ${played}, next ${next?.status}, rows ${JSON.stringify(levelRows)}`),
      ok,
    );
  }

  // T7 / X-AM-1 RB7-A4 (A9): Generate an americano of 8 on 2 courts for 7 rounds draws the engine-12 session: c* = min(2, 8 / 4) = 2 courts
  // a round, so 2 × 7 = 14 matches; 8 seats a round over 8 players, so nobody sits; 28 partnerships = C(8, 2), each pair once.
  {
    const compId = v1data<{ id: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B T7 ${tag}`, visibility: "private" }),
    )?.id;
    const divId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", {
        name: "W7 B draw", sport_key: "generic", variant_key: "score",
        config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false },
      }),
    )?.id;
    const PLAYERS = 8;
    const COURTS = 2;
    const ROUNDS = 7;
    const players: unknown[] = [];
    for (let i = 0; i < PLAYERS; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7b T7 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId
      ? v1data<{ id: string } | undefined>(
          await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: COURTS, rounds: ROUNDS } }),
        )?.id
      : undefined;
    const generated = stageId ? await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST") : undefined;
    type Side = { players: { person_id: string }[] };
    type View = { rounds?: { round_no: number; matches?: { team1: Side; team2: Side }[] }[] };
    const rounds = (stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/americano`)) : undefined)?.rounds ?? [];
    const matches = rounds.flatMap((r) => r.matches ?? []);
    const pairs = matches.flatMap((m) => [m.team1, m.team2].map((s) => s.players.map((p) => p.person_id).sort().join("+")));
    const sits = rounds.map((r) => PLAYERS - new Set((r.matches ?? []).flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id))).size);
    const want = Math.min(COURTS, Math.floor(PLAYERS / 4)) * ROUNDS;
    const ok =
      entrants?.status === 201 && (generated?.status ?? 500) < 300 && rounds.length === ROUNDS && matches.length === want && want === 14 &&
      pairs.length === 28 && new Set(pairs).size === 28 && sits.every((n) => n === 0);
    w7Check(
      `W7a-B T7 X-AM-1 RB7-A4: Generate an americano of ${PLAYERS} on ${COURTS} courts for ${ROUNDS} rounds draws ${want} matches, 28 distinct partnerships, no sit-out` +
        (ok ? "" : ` — entrants ${entrants?.status}, generate ${generated?.status}, rounds ${rounds.length}, matches ${matches.length}, pairs ${pairs.length}/${new Set(pairs).size}, sits ${JSON.stringify(sits)}`),
      ok,
    );
  }

  // T8 / X-AM-7 RB7-O6: a 9th player added after round 1 is seated by a redraw of rounds 2-5; round 1 stands.
  {
    const compId = v1data<{ id: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B T8 ${tag}`, visibility: "private" }),
    )?.id;
    const divId = v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", {
        name: "W7 B late", sport_key: "generic", variant_key: "score",
        config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false },
      }),
    )?.id;
    const person = async (i: number) => v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7b T8 ${i} ${tag}`, consent: {} }))?.id;
    const players: unknown[] = [];
    for (let i = 1; i <= 8; i++) players.push({ kind: "individual", display_name: `Player ${i}`, seed: i, members: [{ person_id: await person(i), is_captain: false, roles: [] }] });
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId
      ? v1data<{ id: string } | undefined>(
          await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 5 } }),
        )?.id
      : undefined;
    const generated = stageId ? await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST") : undefined;
    const started = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    type Side = { players: { person_id: string }[] };
    type View = { rounds?: { round_no: number; matches?: { fixture_id: string; team1: Side; team2: Side }[] }[] };
    const view = async () => (stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/americano`)) : undefined);
    const round1 = ((await view())?.rounds ?? []).find((r) => r.round_no === 1)?.matches ?? [];
    let played = 0;
    for (const m of round1) {
      const s = await v1(owner, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
      const r = await v1(owner, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 21, p2Score: 15 } });
      if (s.status === 201 && r.status === 201) played++;
    }
    const round1Played = JSON.stringify(((await view())?.rounds ?? []).find((r) => r.round_no === 1)?.matches ?? []);
    const ninthPerson = await person(9);
    const added = divId
      ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", { kind: "individual", display_name: "Player 9", members: [{ person_id: ninthPerson, is_captain: false, roles: [] }] })
      : undefined;
    const late = added ? v1data<{ late_entry?: { format?: string; joined_before_round?: number; redrawn?: { from_round: number; to_round: number } | null } } | undefined>(added)?.late_entry : undefined;
    const rounds = (await view())?.rounds ?? [];
    const seatedIn = (n: number) => (rounds.find((r) => r.round_no === n)?.matches ?? []).flatMap((m) => [...m.team1.players, ...m.team2.players].map((p) => p.person_id));
    const later = [2, 3, 4, 5].map(seatedIn);
    const distinct = new Set(later.flat());
    const sameRound1 = round1.length === 2 && JSON.stringify(rounds.find((r) => r.round_no === 1)?.matches ?? []) === round1Played;
    const ok =
      entrants?.status === 201 && (generated?.status ?? 500) < 300 && (started?.status ?? 500) < 300 && played === 2 && added?.status === 201 &&
      late?.format === "americano" && late.joined_before_round === 2 && late.redrawn?.from_round === 2 && late.redrawn.to_round === 5 &&
      sameRound1 && later.every((s) => s.length === 8 && new Set(s).size === 8) && distinct.size === 9 && distinct.has(ninthPerson ?? "");
    w7Check(
      "W7a-B T8 X-AM-7 RB7-O6: a 9th player added after round 1 is seated by a redraw of rounds 2-5 (9 distinct persons, 8 a round); round 1 stands" +
        (ok ? "" : ` — entrants ${entrants?.status}, generate ${generated?.status}, start ${started?.status}, played ${played}, add ${added?.status}, late ${JSON.stringify(late)}, round 1 kept ${sameRound1}, later ${JSON.stringify(later.map((s) => s.length))}, distinct ${distinct.size}`),
      ok,
    );
    // Fix round 1 (I1): the redraw is an undo barrier - Undo is refused 409 AMERICANO_REDRAW_NOT_UNDOABLE and moves nothing.
    const undone = divId ? await v1(owner, `/api/v1/divisions/${divId}/undo`, "POST", {}) : undefined;
    const roundsAfter = JSON.stringify((await view())?.rounds ?? []);
    const refusedOk = undone?.status === 409 && undone.json.error?.code === "AMERICANO_REDRAW_NOT_UNDOABLE" && roundsAfter === JSON.stringify(rounds);
    w7Check(
      "W7a-B T8 fix round 1 I1: Undo after the late add's redraw is refused 409 AMERICANO_REDRAW_NOT_UNDOABLE and moves nothing" +
        (refusedOk ? "" : ` — undo ${undone?.status} ${undone?.json.error?.code}, rounds unchanged ${roundsAfter === JSON.stringify(rounds)}`),
      refusedOk,
    );
  }

  // T9 / X-AM-11 RB7-T1, T2, T5: timed rounds open at the PATCH door; Time ends an in-play timed court; a game-out court refuses it.
  {
    const GENERIC = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
    /** A generic americano of eight on 2 courts for 2 rounds (drawn, not started); its stage and division ids. */
    const session = async (label: string) => {
      const compId = v1data<{ id: string } | undefined>(
        await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B T9 ${label} ${tag}`, visibility: "private" }),
      )?.id;
      const divId = v1data<{ id: string } | undefined>(
        await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", { name: `W7 B ${label}`, sport_key: "generic", variant_key: "score", config: GENERIC }),
      )?.id;
      const players: unknown[] = [];
      for (let i = 1; i <= 8; i++) {
        const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7b T9 ${label} ${i} ${tag}`, consent: {} }))?.id;
        players.push({ kind: "individual", display_name: `Player ${i}`, seed: i, members: [{ person_id: personId, is_captain: false, roles: [] }] });
      }
      if (divId) await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players);
      const stageId = divId
        ? v1data<{ id: string } | undefined>(
            await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 2 } }),
          )?.id
        : undefined;
      return { divId, stageId };
    };
    type Side = { entrant_id: string };
    type View = { rounds?: { round_no: number; matches?: { fixture_id: string; court: number; href?: string; team1: Side; team2: Side }[] }[] };
    /** Draw and start the session, start its round-1 court `court`, and post `events` after the start; the court and the last seq. */
    const inPlay = async (divId: string | undefined, stageId: string | undefined, court: number, tally: [number, number]) => {
      if (stageId) await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
      if (divId) await v1(owner, `/api/v1/divisions/${divId}/start`, "POST");
      const m = (stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/americano`)) : undefined)?.rounds
        ?.find((r) => r.round_no === 1)?.matches?.find((x) => x.court === court);
      let seq = 0;
      const events = [
        { type: "core.start", payload: {} },
        ...(m ? [{ type: "generic.score", payload: { by: m.team1.entrant_id, points: tally[0] } }, { type: "generic.score", payload: { by: m.team2.entrant_id, points: tally[1] } }] : []),
      ];
      for (const ev of events) {
        const res = m ? await v1(owner, `/api/v1/fixtures/${m.fixture_id}/events`, "POST", { expected_seq: seq, ...ev }) : undefined;
        if (res?.status !== 201) break;
        seq = v1data<{ seq: number }>(res).seq;
      }
      return { m, seq };
    };

    const timed = await session("timed");
    const patched = timed.stageId ? await v1(owner, `/api/v1/stages/${timed.stageId}`, "PATCH", { matchLength: "timed", roundMinutes: 12 }) : undefined;
    const settings = patched ? v1data<{ settings?: { matchLength?: string; roundMinutes?: number } } | undefined>(patched)?.settings : undefined;
    w7Check(
      "W7a-B T9 RB7-T1: PATCH /stages/{id} { matchLength: timed, roundMinutes: 12 } on a generic americano answers 200 and stores timed rounds of 12 minutes" +
        (patched?.status === 200 ? "" : ` — ${patched?.status} ${patched?.json.error?.code}`),
      patched?.status === 200 && settings?.matchLength === "timed" && settings.roundMinutes === 12,
    );
    const court = await inPlay(timed.divId, timed.stageId, 2, [5, 3]);
    const time = court.m ? await v1(owner, `/api/v1/fixtures/${court.m.fixture_id}/events`, "POST", { expected_seq: court.seq, type: "core.time_called", payload: {} }) : undefined;
    const answered = time?.status === 201 ? v1data<{ status: string; outcome: { winner?: string } | null }>(time) : undefined;
    w7Check(
      "W7a-B T9 X-AM-11 RB7-T2: Time on an in-play timed generic americano court (5-3) answers 201 decided, the leading pair the winner" +
        (answered ? "" : ` — seq ${court.seq}, ${time?.status} ${time?.json.error?.code}`),
      court.seq === 3 && answered?.status === "decided" && answered.outcome?.winner === court.m?.team1.entrant_id,
    );

    // T10 / RB7-S1, T5: the timed session's court 1, started, offers Call time on the court's device link - the page itself (the console's
    // Match actions panel is absent until its button opens it, so its HTML can say nothing about Time: fix round 2, N4, keeps the device
    // half only). The negative control: an in-play court of a game-out session offers no Call time on its device link.
    const court1 = (timed.stageId ? v1data<View | undefined>(await v1(owner, `/api/v1/stages/${timed.stageId}/americano`)) : undefined)?.rounds
      ?.find((r) => r.round_no === 1)?.matches?.find((x) => x.court === 1);
    const started1 = court1 ? await v1(owner, `/api/v1/fixtures/${court1.fixture_id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} }) : undefined;
    const devicePage = async (fixtureId: string | undefined) => {
      const link = fixtureId ? await v1(owner, `/api/v1/fixtures/${fixtureId}/device-links`, "POST", { label: "W7B T10 court" }) : undefined;
      const secret = link ? (v1data<{ secret?: string } | undefined>(link)?.secret ?? "") : "";
      return secret ? await html(newSession(), `/score/${secret}`) : undefined;
    };
    const timedPhone = await devicePage(court1?.fixture_id);

    const gameOut = await session("game-out");
    const other = await inPlay(gameOut.divId, gameOut.stageId, 1, [2, 1]);
    const gameOutPhone = await devicePage(other.m?.fixture_id);
    const offers = (page: { status: number; body: string } | undefined) => page?.status === 200 && page.body.includes('data-testid="pad-time-call"');
    w7Check(
      "W7a-B T10 RB7-S1 RB7-T5: a started court of a timed americano offers Call time on its device link (pad-time-call); an in-play game-out court's does not" +
        (timedPhone?.status === 200 && gameOutPhone?.status === 200 ? "" : ` — start ${started1?.status}, timed device ${timedPhone?.status}, game-out device ${gameOutPhone?.status}`),
      started1?.status === 201 && offers(timedPhone) && gameOutPhone?.status === 200 && !offers(gameOutPhone) &&
        gameOutPhone.body.includes('data-role="v3-tiles"'), // the control: the game-out page did render its pad (the board), just no Time
    );

    const refusedTime = other.m ? await v1(owner, `/api/v1/fixtures/${other.m.fixture_id}/events`, "POST", { expected_seq: other.seq, type: "core.time_called", payload: {} }) : undefined;
    const refusal: { code?: string; reason?: string } | undefined = refusedTime?.json.error;
    w7Check(
      "W7a-B T9 RB7-T5: Time on an in-play game-out americano court is 422 TIME_CALLED_NOT_OFFERED game_out" +
        (refusedTime?.status === 422 ? "" : ` — seq ${other.seq}, ${refusedTime?.status} ${refusal?.code}`),
      other.seq === 3 && refusedTime?.status === 422 && refusal?.code === "TIME_CALLED_NOT_OFFERED" && refusal.reason === "game_out",
    );
  }

  check(`w7AmericanoB: all ${EXPECTED_CHECKS} counted checks ran (ran ${checked})`, checked === EXPECTED_CHECKS);
}
