// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { appendScoreEvent, call, check, html, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { CHESS_SPORT_KEY } from "../../../apps/web/src/lib/chess-individual-only-rule.ts";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE } from "../../../apps/web/src/lib/pair-format-rule.ts";

/**
 * W7a americano and mexicano, app PR A (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md)
 * — the app PR's smoke proof, over real HTTP against a live server. One counted check per task that owes one, each beside the state it proves; the
 * rulebook's RB7 rows are cited in the labels.
 *
 * T3 (RB7-R1, S5, R4): the server refuses a pair format where it cannot be played, by name, before the paid gate. A team-only sport (the first the
 * engine's registry declares with no individual kind: football today) answers `POST /divisions/{id}/stages` with an americano stage 422
 * PAIR_FORMAT_NEEDS_INDIVIDUALS and writes no stage; a generic division on its win_loss variant answers 422 PAIR_FORMAT_NEEDS_SCORE. Both
 * sentences say what to choose instead. The owner is put on Community, so a format the product refuses is shown to answer before the
 * `formats.advanced` 402 (the gate it used to meet first).
 *
 * T5 (RB7-R5, R6): the `formats.advanced` denied state. On the same Community owner, a division that CAN play americano (badminton,
 * individuals) answers the americano stage 402 PAYMENT_REQUIRED with `feature_key: "formats.advanced"` (the key the builder's and the panel's
 * paywall reads) and writes no stage.
 *
 * T6 (RB7-B4, T1): the session settings lock at round 1. The owner is moved to Pro (americano is a `formats.advanced` kind); an americano
 * stage on a generic score division with eight person-backed individuals is created, generated and started; the bye credit is changed before any
 * match starts (200), the scorer's `core.start` lands on a round-1 match, and the next `PATCH /stages/{id}` is 409 AMERICANO_SETTINGS_LOCKED with
 * the stored setting unchanged.
 *
 * T9 (RB7-L3, E11): the table on `GET /stages/{id}/americano` after that no-show - every player, diff/won/byes on each row, the session
 * settings, the absentee uncredited and the other three credited once.
 *
 * T7 (RB7-O13): the organiser's no-show. On a second started americano, one person of a round-1 match's home pair is recorded absent over
 * `POST /fixtures/{id}/no-show`: 200 naming them, the match reads `forfeited`, and its ledger holds one walkover, the home pair's.
 *
 * T10 (RB7-M5, M7): the mexicano "Draw next round" door. An eight-player, two-court mexicano is generated and started; round 1 is decided on
 * the scorer's events route; `POST /stages/{id}/next-round` draws round 2 (200, `created: 2`); a second press for the same round is 409
 * MEXICANO_ROUND_OPEN naming round 2 and both its courts, and writes nothing.
 *
 * T14 (RB7-M5): a mexicano ends only at Finish. On a division with auto-progress ON, round 1 of an eight-player mexicano is decided on the scorer's
 * events route and the stage is still `active` (an americano of the same shape would complete itself).
 *
 * Own fresh owner; keyless; every read and write is a v1 route. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=w7AmericanoA runs it alone (SELECTABLE_SUITES).
 */
export async function w7AmericanoASuite(): Promise<void> {
  // T3: 2. T5: 1. T6: 1. T7: 1. T9: 1. T10: 2. T11: 1. T14: 1. P1 G3 #341: 1.
  const EXPECTED_CHECKS = 11;
  let checked = 0;
  const w7Check = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+w7a_${tag}@resend.dev`);
  const orgId = who.org_id;
  // Community: americano is a `formats.advanced` kind, so a refusal that answered after the gate would read 402 here, never 422.
  await setPlan(orgId, "community", owner);
  const compId = v1data<{ id: string } | undefined>(
    await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano A ${tag}`, visibility: "private" }),
  )?.id;
  async function division(label: string, sport_key: string, variant_key: string, config: Record<string, unknown> = {}) {
    return v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", { name: label, sport_key, variant_key, config }),
    )?.id;
  }
  const americano = { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 3 } };
  /** T15 fix wave (review m8): a list read a check stands on. `rows` is set only when the GET answered 200 - a failed read is never
   *  "nothing written" (it used to fold to `[]` and pass). */
  async function listed<T>(path: string): Promise<{ status: number; rows: T[] | undefined }> {
    const res = await v1(owner, path);
    const rows = res.status === 200 ? v1data<T[] | undefined>(res) : undefined;
    return { status: res.status, rows: Array.isArray(rows) ? rows : undefined };
  }

  // T3 / RB7-R1: a team-only sport, read off the engine's registry (never typed here).
  {
    const team = builtinModules.find((m) => m.key !== CHESS_SPORT_KEY && !effectiveEntrantModel(m.entrantModel ?? null, null).kinds.includes("individual"));
    const divId = team ? await division("Team americano", team.key, Object.keys(team.variants)[0]) : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const stages = divId ? await listed<unknown>(`/api/v1/divisions/${divId}/stages`) : undefined;
    const ok =
      res?.status === 422 && res.json?.error?.code === PAIR_FORMAT_NEEDS_INDIVIDUALS && /Choose/.test(String(res.json?.error?.message)) && stages?.rows?.length === 0;
    w7Check(
      `w7 RB7-R1 an americano stage on a team-only sport (${team?.key}) is refused 422 PAIR_FORMAT_NEEDS_INDIVIDUALS before the plan gate, naming what to choose, and writes no stage` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} "${res?.json?.error?.message}", stages GET ${stages?.status} ${stages?.rows?.length}`),
      ok,
    );
  }

  // T3 / RB7-S5: generic on its win_loss variant (the variant whose engine preset records only a winner).
  {
    const generic = builtinModules.find((m) => Object.values(m.variants).some((v) => (v as { resultMode?: unknown }).resultMode === "win_loss"));
    const variant = generic ? Object.entries(generic.variants).find(([, v]) => (v as { resultMode?: unknown }).resultMode === "win_loss")?.[0] : undefined;
    const divId = generic && variant ? await division("Win-loss americano", generic.key, variant) : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const ok = res?.status === 422 && res.json?.error?.code === PAIR_FORMAT_NEEDS_SCORE && /Choose/.test(String(res.json?.error?.message));
    w7Check(
      `w7 RB7-S5 an americano stage on a ${generic?.key} ${variant} division is refused 422 PAIR_FORMAT_NEEDS_SCORE before the plan gate, naming what to choose` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} "${res?.json?.error?.message}"`),
      ok,
    );
  }

  // T5 / RB7-R6: a playable division (badminton narrowed to individuals), so the only refusal left is the plan's.
  {
    const badminton = builtinModules.find((m) => m.key === "badminton");
    const divId = badminton
      ? await division("Badminton americano", badminton.key, Object.keys(badminton.variants)[0], { entrants: { kinds: ["individual"], defaultKind: "individual" } })
      : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const stages = divId ? await listed<unknown>(`/api/v1/divisions/${divId}/stages`) : undefined;
    const featureKey = (res?.json?.error as { feature_key?: string } | undefined)?.feature_key;
    const ok = res?.status === 402 && res.json?.error?.code === "PAYMENT_REQUIRED" && featureKey === "formats.advanced" && stages?.rows?.length === 0;
    w7Check(
      `w7 RB7-R6 an americano stage on a Community org's badminton division is refused 402 with feature_key formats.advanced and writes no stage` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} feature_key=${featureKey}, stages GET ${stages?.status} ${stages?.rows?.length}`),
      ok,
    );
  }

  // T6 / RB7-B4: the settings are locked once round 1 starts. Pro from here on (the americano stage must be written to be patched).
  {
    await setPlan(orgId, "pro", owner);
    const divId = await division("Americano settings", "generic", "score", { points: { w: 3, d: 1, l: 0 }, progressScore: false });
    const players: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7a T6 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId ? v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano))?.id : undefined;
    const gen = stageId ? v1data<{ fixtures?: { id: string; round_no: number }[] } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST")) : undefined;
    const startedDiv = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    const before = stageId ? await v1(owner, `/api/v1/stages/${stageId}`, "PATCH", { byeCredit: "none" }) : undefined;
    const first = gen?.fixtures?.find((f) => f.round_no === 1);
    const start = first ? await appendScoreEvent(owner, first.id, "core.start", {}) : undefined;
    const locked = stageId ? await v1(owner, `/api/v1/stages/${stageId}`, "PATCH", { byeCredit: "average" }) : undefined;
    const stored = stageId ? v1data<{ config?: { byeCredit?: string } } | undefined>(await v1(owner, `/api/v1/stages/${stageId}`))?.config?.byeCredit : undefined;
    const ok =
      entrants?.status === 201 && before?.status === 200 && (startedDiv?.status ?? 500) < 300 && start?.status === 201 &&
      locked?.status === 409 && locked.json?.error?.code === "AMERICANO_SETTINGS_LOCKED" && stored === "none";
    w7Check(
      `w7 RB7-B4 an americano's bye credit changes before round 1 (200) and is locked once a round-1 match starts: 409 AMERICANO_SETTINGS_LOCKED, the stored setting unchanged` +
        (ok ? "" : ` — entrants ${entrants?.status}, before ${before?.status}, start-div ${startedDiv?.status}, core.start ${start?.status}, after ${locked?.status} ${locked?.json?.error?.code}, stored ${stored}`),
      ok,
    );
  }

  // T7 / RB7-O13: the organiser's no-show over `POST /fixtures/{id}/no-show`. Its own americano (Pro from T6 on), started; one person of a
  // round-1 match's home pair (read off the entrant route, the stored members) is absent: the answer names them, the match reads
  // `forfeited`, and the walkover on its ledger is the home pair's.
  {
    const divId = await division("Americano no-show", "generic", "score", { points: { w: 3, d: 1, l: 0 }, progressScore: false });
    const players: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7a T7 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const stageId = divId ? v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano))?.id : undefined;
    const gen = stageId ? v1data<{ fixtures?: { id: string; round_no: number }[] } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST")) : undefined;
    const startedDiv = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    const matchId = gen?.fixtures?.find((f) => f.round_no === 1)?.id;
    const fixture = async () => (matchId ? v1data<{ status?: string; home_entrant_id?: string } | undefined>(await v1(owner, `/api/v1/fixtures/${matchId}`)) : undefined);
    const homeId = (await fixture())?.home_entrant_id;
    const absentId = homeId
      ? v1data<{ members?: { person_id: string }[] } | undefined>(await v1(owner, `/api/v1/entrants/${homeId}`))?.members?.[0]?.person_id
      : undefined;
    const res = matchId && absentId ? await v1(owner, `/api/v1/fixtures/${matchId}/no-show`, "POST", { absent: [absentId] }) : undefined;
    const answer = res ? v1data<{ status?: string; absent?: string[] } | undefined>(res) : undefined;
    const status = (await fixture())?.status;
    const ledger = matchId ? await listed<{ type: string; payload: { by?: string; reason?: string } }>(`/api/v1/fixtures/${matchId}/events`) : undefined;
    const forfeits = (ledger?.rows ?? []).filter((e) => e.type === "core.forfeit");
    const ok =
      entrants?.status === 201 && (startedDiv?.status ?? 500) < 300 && res?.status === 200 && answer?.status === "forfeited" &&
      answer.absent?.length === 1 && answer.absent[0] === absentId && status === "forfeited" &&
      ledger?.status === 200 && forfeits.length === 1 && forfeits[0].payload.by === homeId && forfeits[0].payload.reason === "walkover";
    w7Check(
      `w7 RB7-O13 a no-show on a started americano's round-1 match answers 200 naming the absent player, and the match reads forfeited as the home pair's walkover` +
        (ok ? "" : ` — entrants ${entrants?.status}, start-div ${startedDiv?.status}, no-show ${res?.status} ${res?.json?.error?.code}, status ${status}, events GET ${ledger?.status}, forfeits ${JSON.stringify(forfeits.map((e) => e.payload))}`),
      ok,
    );

    // T9 / RB7-L3, E11: the panel's table over `GET /stages/{id}/americano` is the one standings read - every player listed, each row
    // carrying diff, matches won and byes, the session settings beside it, and the walkover just recorded already on it (the absentee
    // holds no credit, the other three one each).
    const view = stageId
      ? v1data<{ settings?: { byeCredit?: string }; leaderboard?: { person_id: string; diff?: unknown; won?: unknown; byes?: unknown; credits?: number }[] } | undefined>(
          await v1(owner, `/api/v1/stages/${stageId}/americano`),
        )
      : undefined;
    const rows = view?.leaderboard ?? [];
    const top = rows[0];
    const creditsOf = (p: string | undefined) => rows.find((r) => r.person_id === p)?.credits;
    const credited = rows.filter((r) => r.credits === 1).length;
    const tableOk =
      view?.settings?.byeCredit === "average" && rows.length === 8 && typeof top?.diff === "number" && typeof top?.won === "number" &&
      typeof top?.byes === "number" && creditsOf(absentId) === 0 && credited === 3;
    w7Check(
      `w7 RB7-L3 the americano table lists all 8 players with diff, won and byes, settings.byeCredit average, and the walkover credits the three present (the absentee none)` +
        (tableOk ? "" : ` — byeCredit ${view?.settings?.byeCredit}, rows ${rows.length}, top ${JSON.stringify(top)}, absentee credits ${creditsOf(absentId)}, credited ${credited}`),
      tableOk,
    );
  }

  // T10 / RB7-M5, M7: the mexicano door over its real route. Pro from T6 on.
  {
    const divId = await division("Mexicano door", "generic", "score", { points: { w: 3, d: 1, l: 0 }, progressScore: false });
    const players: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7a T10 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Player ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const mexicano = { ...americano, name: "Mexicano", config: { ...americano.config, mode: "mexicano" } };
    const stageId = divId ? v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", mexicano))?.id : undefined;
    const gen = stageId ? v1data<{ fixtures?: { id: string; round_no: number }[] } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST")) : undefined;
    const startedDiv = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    const round1 = (gen?.fixtures ?? []).filter((f) => f.round_no === 1);
    const decided: number[] = [];
    for (const f of round1) {
      const start = await appendScoreEvent(owner, f.id, "core.start", {});
      const result = await appendScoreEvent(owner, f.id, "generic.result", { p1Score: 21, p2Score: 15 });
      decided.push(start.status === 201 && result.status === 201 ? 1 : 0);
    }
    const fixtureCount = async () => (divId ? ((await listed<unknown>(`/api/v1/divisions/${divId}/fixtures`)).rows?.length ?? -1) : -1);
    const next = stageId ? await v1(owner, `/api/v1/stages/${stageId}/next-round`, "POST") : undefined;
    const created = next ? v1data<{ created?: number } | undefined>(next)?.created : undefined;
    const drawOk =
      entrants?.status === 201 && (startedDiv?.status ?? 500) < 300 && round1.length === 2 && decided.every((d) => d === 1) &&
      next?.status === 200 && created === 2;
    w7Check(
      `w7 RB7-M5 once every court of a mexicano's round 1 is decided, POST /stages/{id}/next-round draws round 2: 200, created 2` +
        (drawOk ? "" : ` — entrants ${entrants?.status}, start-div ${startedDiv?.status}, round1 ${round1.length}, decided ${decided.join(",")}, next ${next?.status} ${next?.json?.error?.code} created ${created}`),
      drawOk,
    );
    const before = await fixtureCount();
    const again = stageId ? await v1(owner, `/api/v1/stages/${stageId}/next-round`, "POST") : undefined;
    // The refusal's facts beside its code (MEXICANO_ROUND_OPEN's round and courts), read through a declared shape - no cast.
    const err: { code?: string; round?: number; courts?: number[] } | undefined = again?.json?.error;
    const after = await fixtureCount();
    const againOk = again?.status === 409 && err?.code === "MEXICANO_ROUND_OPEN" && err.round === 2 && JSON.stringify(err.courts) === "[1,2]" && before === after && before > 0;
    w7Check(
      `w7 RB7-M7 a second next-round press for the same round is 409 MEXICANO_ROUND_OPEN naming round 2, courts [1,2], and writes nothing` +
        (againOk ? "" : ` — ${again?.status} ${err?.code} round ${err?.round} courts ${JSON.stringify(err?.courts)}, fixtures ${before} -> ${after}`),
      againOk,
    );

    // T11 / RB7-M5, M6 (the rail's door): the division page's own HTML holds the door once round 2 is open. Anchored on `="` (React writes an
    // omitted prop as "$undefined"). The page is read AFTER the second press, so round 2 is open and the door is the disabled kind.
    const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
    const orgSlug = orgs.find((o) => o.id === orgId)?.slug;
    const compSlug = v1data<{ slug: string } | undefined>(await v1(owner, `/api/v1/competitions/${compId}`))?.slug;
    const divSlug = v1data<{ slug: string } | undefined>(await v1(owner, `/api/v1/divisions/${divId}`))?.slug;
    const page = await html(owner, `/o/${orgSlug}/c/${compSlug}/d/${divSlug}?tab=fixtures`);
    w7Check(
      `w7 RB7-M5/M6 the mexicano division page's HTML holds data-testid="stage-draw-next" (the rail's door, round 2 open)` +
        (page.status === 200 && page.body.includes('data-testid="stage-draw-next"') ? "" : ` — ${page.status}, ${orgSlug}/${compSlug}/${divSlug}`),
      page.status === 200 && page.body.includes('data-testid="stage-draw-next"'),
    );
    // P1 G3 #341: the same card says how it ranks and offers no points rule. Anchored on the rendered markup (the sentence is also in the
    // dictionary the page hands the client).
    const personal = /data-testid="stage-format-summary">[^<]*Ranked by personal points/.test(page.body);
    w7Check(
      `p1g3 #341 the mexicano card's summary says "Ranked by personal points" and there is no Points button` +
        (personal && !page.body.includes('data-testid="stage-tool-points"') ? "" : ` — sentence ${personal}`),
      page.status === 200 && personal && !page.body.includes('data-testid="stage-tool-points"'),
    );
  }

  // T14 / RB7-M5: auto-progress ON never ends a mexicano - the organiser's Finish does. Round 1 decided, the stage is still `active`.
  {
    const divId = await division("Mexicano auto-progress", "generic", "score", { points: { w: 3, d: 1, l: 0 }, progressScore: false });
    const players: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      const personId = v1data<{ id: string } | undefined>(await v1(owner, "/api/v1/persons", "POST", { full_name: `W7a T14 ${i + 1} ${tag}`, consent: {} }))?.id;
      players.push({ kind: "individual", display_name: `Auto ${i + 1}`, seed: i + 1, members: [{ person_id: personId, is_captain: false, roles: [] }] });
    }
    const entrants = divId ? await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", players) : undefined;
    const auto = divId ? await v1(owner, `/api/v1/divisions/${divId}`, "PATCH", { auto_progress: true }) : undefined;
    const mexicano = { ...americano, name: "Mexicano auto", config: { ...americano.config, mode: "mexicano" } };
    const stageId = divId ? v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", mexicano))?.id : undefined;
    const gen = stageId ? v1data<{ fixtures?: { id: string; round_no: number }[] } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST")) : undefined;
    const startedDiv = divId ? await v1(owner, `/api/v1/divisions/${divId}/start`, "POST") : undefined;
    const round1 = (gen?.fixtures ?? []).filter((f) => f.round_no === 1);
    const decided: number[] = [];
    for (const f of round1) {
      const start = await appendScoreEvent(owner, f.id, "core.start", {});
      const result = await appendScoreEvent(owner, f.id, "generic.result", { p1Score: 21, p2Score: 15 });
      decided.push(start.status === 201 && result.status === 201 ? 1 : 0);
    }
    const stages = divId ? v1data<{ id: string; status: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`)) : undefined;
    const status = stages?.find((s) => s.id === stageId)?.status;
    const stillActive = entrants?.status === 201 && auto?.status === 200 && (startedDiv?.status ?? 500) < 300 && round1.length === 2 && decided.every((d) => d === 1) && status === "active";
    w7Check(
      `w7 RB7-M5 with auto-progress on, a mexicano's round 1 decided leaves the stage active (only Finish ends a mexicano)` +
        (stillActive ? "" : ` — entrants ${entrants?.status}, auto ${auto?.status}, start-div ${startedDiv?.status}, round1 ${round1.length}, decided ${decided.join(",")}, stage ${status}`),
      stillActive,
    );
  }

  check(`w7a: the W7 americano app-A suite ran its ${EXPECTED_CHECKS} checks (ran ${checked})`, checked > 0 && checked === EXPECTED_CHECKS);
}
