// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { appendScoreEvent, call, check, html, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";
// The reference's places for a finished double elimination (RB6-R3), written FROM THE RULEBOOK by a separate hand: every expected place below is
// its answer over who went out where, never what the app printed.
import { placesRB6 } from "../../../packages/reference/src/families/bracket-finish.ts";

/**
 * Final places (Option A, owner 2026-12-02): the "Final places" card above a bracket, over real HTTP against a live prod build - the page a spectator
 * loads, the console an organiser loads. One counted check per state that owes one, each beside the state it proves:
 *
 *  1. A finished 8-draw double elimination, played out (the home side wins every line) and completed, on a PUBLIC competition: the live page's Standings
 *     tab prints the rulebook's six chips (1st, 2nd, 3rd, 4th, "5th, shared", "7th, shared") over the right names, and NO staff line (`final-places-sub`).
 *  2. A second 8-draw read MID-STAGE, once, in its state: the winners' round and ONE losers' round-1 line played. That loser is out, so exactly one chip
 *     shows - "7th, shared" - over their name; nothing else is printed (nobody else is out).
 *  3. A finished 8-draw single knockout with no third-place match: "1st", "2nd", "3rd, shared" over four names - nothing below the semi-finals.
 *  4. The organiser's console (the owner's signed-in page): the same finished double elimination's card with a staff line under each of the eight names -
 *     "Won the grand final" first - the line the public page of check 1 does not carry.
 *  5. Both finalists withdraw before the grand final: the public card opens with the "Title vacant" cell and "2nd, shared", and nobody is 1st.
 *
 * Expected places: the reference's `placesRB6` over the exits the stored losers'-bracket lines show; a knockout's from the stored final and semi-finals.
 * A page read is cached, so each division is read once, in its final state, polled for a bounded 10 s (as `w6DoubleElimB`'s `livePage`).
 *
 * Badminton only, on purpose: the card reads stored columns (ext_key, status, outcome, the two seats), which no sport's rule reads, and the one sport-dependent
 * write, the scorer's result, is the same for every line here. Own fresh owner; keyless. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=finalPlaces runs it alone (SELECTABLE_SUITES).
 */
export async function finalPlacesSuite(): Promise<void> {
  const EXPECTED_CHECKS = 5;
  let checked = 0;
  const fpCheck = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+fp_${tag}@resend.dev`);
  const orgId = who.org_id;
  // Pro: this suite seats several competitions and divisions, past Community's caps. Nothing checked here is plan-gated.
  await setPlan(orgId, "pro", owner);
  const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
  const org = orgs.find((o) => o.id === orgId);

  type Fx = {
    id: string;
    stage_id: string;
    round_no: number;
    ext_key?: string | null;
    home_entrant_id: string | null;
    away_entrant_id: string | null;
    status: string;
    outcome?: unknown;
  };
  type Outcome = { kind?: string; winner?: string; loser?: string | null } | null | undefined;
  const outcomeOf = (f: Fx) => f.outcome as Outcome;
  const playable = (f: Fx) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null;

  /** A badminton bracket of `n` seeded entrants on its own PUBLIC competition: generated and started. */
  async function bracket(label: string, kind: "double_elim" | "knockout", n: number, config: Record<string, unknown>) {
    const comp = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Final Places ${label} ${tag}`, visibility: "public" }),
    );
    const div = v1data<{ id: string; slug: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${comp?.id}/divisions`, "POST", { name: label, sport_key: "badminton", variant_key: "bwf", config: {} }),
    );
    await v1(
      owner,
      `/api/v1/divisions/${div?.id}/entrants`,
      "POST",
      Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `${label} P${i + 1} ${tag}`, seed: i + 1 })),
    );
    const stageId = v1data<{ id: string } | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/stages`, "POST", { seq: 1, kind, name: label, config }))?.id;
    await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    await v1(owner, `/api/v1/divisions/${div?.id}/start`, "POST");
    const lines = async () => (v1data<Fx[] | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/fixtures`)) ?? []).filter((f) => f.stage_id === stageId);
    const names = async () =>
      new Map((v1data<{ id: string; display_name: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${div?.id}/entrants`)) ?? []).map((e) => [e.id, e.display_name]));
    return {
      comp,
      div,
      stageId,
      lines,
      names,
      live: `/live/${org?.slug}/${comp?.slug}/${div?.slug}?tab=standings`,
      console: `/o/${org?.slug}/c/${comp?.slug}/d/${div?.slug}?tab=fixtures`,
    };
  }

  /** The home side wins two games to love, through the scorer's own route; true when the deciding event landed. */
  async function homeWins(fixtureId: string): Promise<boolean> {
    await appendScoreEvent(owner, fixtureId, "core.start", {});
    await appendScoreEvent(owner, fixtureId, "badminton.game.summary", { home: 21, away: 10 });
    const last = await appendScoreEvent(owner, fixtureId, "badminton.game.summary", { home: 21, away: 12 });
    return last.status < 300;
  }
  /** Play playable lines until `stop` is true (or none is left); returns how many were played. */
  async function playUntil(lines: () => Promise<Fx[]>, stop: (all: Fx[]) => boolean): Promise<number> {
    let played = 0;
    for (let pass = 0; pass < 40; pass++) {
      const all = await lines();
      if (stop(all)) break;
      const next = all.find(playable);
      if (next === undefined) break;
      if (await homeWins(next.id)) played++;
    }
    return played;
  }

  /** The English ordinal, written here (independent of the app's dictionary). */
  const ordinal = (n: number): string => {
    const tens = n % 100;
    return `${n}${tens >= 11 && tens <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
  };
  const chipText = (rank: number, shared: boolean) => (shared ? `${ordinal(rank)}, shared` : ordinal(rank));
  const chipsOf = (body: string) => [...body.matchAll(/data-testid="final-places-chip"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");
  const namesOf = (body: string) => [...body.matchAll(/data-testid="final-places-name"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");
  const subsOf = (body: string) => [...body.matchAll(/data-testid="final-places-sub"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");
  const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
  /** The card's OWN markup: its `<section data-testid="final-places">` to the first `</section>` (the card holds no other section). The page around it - a
   *  champion banner, a table, the bracket's own "Won the ..." lines - is not the card's to answer for. Empty when the card is absent. */
  const cardOf = (body: string) => {
    const at = body.indexOf('data-testid="final-places"');
    if (at < 0) return "";
    const end = body.indexOf("</section>", at);
    return end < 0 ? "" : body.slice(at, end);
  };

  /** The page, polled (a read is cached) until `ready(body)`. */
  async function page(session: ReturnType<typeof newSession>, path: string, ready: (body: string) => boolean) {
    let res = await html(session, path);
    for (let tries = 0; tries < 20 && res.status === 200 && !ready(res.body); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      res = await html(session, path);
    }
    return res;
  }

  const lbExits = (rows: Fx[]) =>
    rows
      .filter((f) => /^lb-r\d+-i\d+$/.test(f.ext_key ?? "") && f.status === "decided" && typeof outcomeOf(f)?.loser === "string")
      .map((f) => ({ entrantId: outcomeOf(f)!.loser as string, lbRound: Number(/^lb-r(\d+)-/.exec(f.ext_key ?? "")?.[1]) + 1 }));

  // ─── Check 1: a finished 8-draw's public card ───────────────────────────────────────────────────────────────────────────────────────────
  // Also leaves the finished division for check 4 (the console's staff lines).
  const finished = await bracket("Places 8", "double_elim", 8, { bracketReset: false });
  {
    const played = await playUntil(finished.lines, () => false);
    const completed = await v1(owner, `/api/v1/stages/${finished.stageId}/complete`, "POST");
    const rows = await finished.lines();
    const grand = rows.find((f) => f.ext_key === "gf" && f.status === "decided");
    const want =
      grand && outcomeOf(grand)?.winner && typeof outcomeOf(grand)?.loser === "string"
        ? placesRB6({
            title: { kind: "champion", champion: outcomeOf(grand)!.winner!, runnerUp: outcomeOf(grand)!.loser as string },
            exits: [...lbExits(rows), ...[outcomeOf(grand)!.winner!, outcomeOf(grand)!.loser as string].map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))],
          })
        : undefined;
    const body = (await page(newSession(), finished.live, (b) => chipsOf(b).length >= 6)).body;
    const ranks = want ? [...new Set([...want.values()])].sort((a, b) => a - b) : [];
    const wantChips = ranks.map((r) => chipText(r, [...want!.values()].filter((p) => p === r).length > 1));
    const names = await finished.names();
    const wantNames = want ? [...want].sort((a, b) => a[1] - b[1] || (names.get(a[0]) ?? "").localeCompare(names.get(b[0]) ?? "")).map(([id]) => names.get(id) ?? "") : [];
    const ok =
      played === 14 && completed.status === 200 && want !== undefined &&
      same(chipsOf(body), wantChips) && same(chipsOf(body), ["1st", "2nd", "3rd", "4th", "5th, shared", "7th, shared"]) &&
      same([...namesOf(body)].sort(), [...wantNames].sort()) && subsOf(body).length === 0 && cardOf(body).length > 0 && !/Out in|Won the|Lost the/.test(cardOf(body));
    fpCheck(
      "final places: a finished 8-draw's public card prints the rulebook's six chips (5th and 7th shared) over the right names, and no staff line" +
        (ok ? "" : ` - played ${played}, complete ${completed.status}, chips ${JSON.stringify(chipsOf(body))}, names ${namesOf(body).length}, staff lines ${subsOf(body).length}`),
      ok,
    );
  }

  // ─── Check 2: mid-stage, ONE losers' round-1 line played ───────────────────────────────────────────────────────────────────────────────────
  {
    const mid = await bracket("Mid 8", "double_elim", 8, { bracketReset: false });
    await playUntil(mid.lines, (all) => all.some((f) => /^lb-r0-/.test(f.ext_key ?? "") && f.status === "decided"));
    const rows = await mid.lines();
    const first = rows.filter((f) => /^lb-r0-/.test(f.ext_key ?? "") && f.status === "decided");
    const loser = first[0] ? outcomeOf(first[0])?.loser : undefined;
    const names = await mid.names();
    const body = (await page(newSession(), mid.live, (b) => chipsOf(b).length >= 1)).body;
    const ok =
      first.length === 1 && typeof loser === "string" && same(chipsOf(body), ["7th, shared"]) && same(namesOf(body), [names.get(loser) ?? "?"]) && subsOf(body).length === 0;
    fpCheck(
      "final places: mid-stage, after one losers' round-1 line, the card prints exactly one chip - 7th, shared - over that loser, nobody else" +
        (ok ? "" : ` - decided LB1 lines ${first.length}, chips ${JSON.stringify(chipsOf(body))}, names ${JSON.stringify(namesOf(body))}`),
      ok,
    );
  }

  // ─── Check 3: a finished knockout without a play-off ───────────────────────────────────────────────────────────────────────────────────────
  {
    const ko = await bracket("Knock 8", "knockout", 8, { thirdPlace: false });
    const played = await playUntil(ko.lines, () => false);
    const completed = await v1(owner, `/api/v1/stages/${ko.stageId}/complete`, "POST");
    const rows = await ko.lines();
    const decided = rows.filter((f) => outcomeOf(f)?.winner !== undefined);
    const lost = new Set(decided.map((f) => outcomeOf(f)?.loser).filter((x): x is string => typeof x === "string"));
    const champion = decided.map((f) => outcomeOf(f)!.winner!).find((id) => !lost.has(id));
    const lastRound = Math.max(...decided.map((f) => f.round_no));
    const final = decided.find((f) => f.round_no === lastRound && outcomeOf(f)?.winner === champion);
    const semiLosers = decided.filter((f) => f.round_no === lastRound - 1).map((f) => outcomeOf(f)?.loser as string);
    const names = await ko.names();
    const wantNames = [champion, outcomeOf(final!)?.loser as string, ...semiLosers].map((id) => names.get(id ?? "") ?? "?");
    const body = (await page(newSession(), ko.live, (b) => chipsOf(b).length >= 3)).body;
    const ok =
      played === 7 && completed.status === 200 && champion !== undefined && semiLosers.length === 2 &&
      same(chipsOf(body), ["1st", "2nd", "3rd, shared"]) && namesOf(body).length === 4 && same([...namesOf(body)].sort(), [...wantNames].sort()) && subsOf(body).length === 0;
    fpCheck(
      "final places: a finished 8-draw knockout without a play-off prints 1st, 2nd and a shared 3rd over four names, and nothing below the semi-finals" +
        (ok ? "" : ` - played ${played}, complete ${completed.status}, chips ${JSON.stringify(chipsOf(body))}, names ${namesOf(body).length}`),
      ok,
    );
  }

  // ─── Check 4: the console's staff line ─────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    const res = await page(owner, finished.console, (b) => chipsOf(b).length >= 6);
    const subs = subsOf(res.body);
    const ok = res.status === 200 && chipsOf(res.body).length === 6 && subs.length === 8 && subs[0] === "Won the grand final" && subs[1] === "Lost the grand final";
    fpCheck(
      "final places: the organiser's console card carries a staff line under each of the eight names (1st 'Won the grand final'), the line the public card does not" +
        (ok ? "" : ` - status ${res.status}, chips ${chipsOf(res.body).length}, staff lines ${JSON.stringify(subs)}`),
      ok,
    );
  }

  // ─── Check 5: a vacant title ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    const vac = await bracket("Vacant 4", "double_elim", 4, { bracketReset: true });
    await playUntil(vac.lines, (all) => all.find((f) => f.ext_key === "gf")?.status === "scheduled" && all.find((f) => f.ext_key === "gf")?.home_entrant_id !== null && all.find((f) => f.ext_key === "gf")?.away_entrant_id !== null);
    const gf = (await vac.lines()).find((f) => f.ext_key === "gf");
    const finalists = [gf?.home_entrant_id, gf?.away_entrant_id].filter((x): x is string => typeof x === "string");
    const out = [];
    for (const id of finalists) out.push(await v1(owner, `/api/v1/entrants/${id}/withdraw`, "POST"));
    const completed = await v1(owner, `/api/v1/stages/${vac.stageId}/complete`, "POST");
    const body = (await page(newSession(), vac.live, (b) => b.includes('data-testid="final-places-vacant"'))).body;
    const chips = chipsOf(body);
    const ok =
      finalists.length === 2 && out.every((r) => r.status === 200) && completed.status === 200 &&
      body.includes('data-testid="final-places-vacant"') && body.includes("Title vacant") && chips[0] === "2nd, shared" && !chips.includes("1st");
    fpCheck(
      "final places: both finalists withdrawn before the grand final - the card opens with 'Title vacant' and '2nd, shared', and nobody is 1st" +
        (ok ? "" : ` - finalists ${finalists.length}, complete ${completed.status}, chips ${JSON.stringify(chips)}`),
      ok,
    );
  }

  check(`final places: the suite ran its ${EXPECTED_CHECKS} checks (ran ${checked})`, checked === EXPECTED_CHECKS);
}
