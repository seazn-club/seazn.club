// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { call, check, html, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";

/**
 * W7b PR 1, the ladder's rules and its public page (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md §6.4;
 * rulebook-W7-americano-mexicano-ladder.md §10), over real HTTP against a live server. One ladder of six, P1 to P6 by seed, taken through one evening:
 *
 * - set up and started, with the limits a new ladder has (RB7-D14, D15, D18): 3 rungs up, 1 sent, 1 received, 7 days;
 * - P6 challenging P1, five rungs up, is 422 LADDER_CHALLENGE_OUT_OF_RANGE and makes no challenge (D14);
 * - P5 challenges P2: 201, one open challenge with a reply date, and nobody has moved (D29);
 * - P5 wins and takes rung 2; P2, P3 and P4 each drop one (D1, and the rulebook's own edge-case row);
 * - P6 challenges P3 and the organiser cancels it: nobody moves, and the same two can be matched again at once (designer's call 2026-12-24);
 * - P6 is set as away: that second challenge is cancelled, P6 keeps rung 6, and cannot challenge (D19, D26);
 * - P2 leaves from rung 3: P3, P4 and P6 move up one, and the standings say the same order (D24, D28);
 * - the public page answers 200 to a stranger with the ladder's rungs in that order (D27).
 *
 * Own fresh Pro owner (creating a ladder is a paid format); keyless; v1 routes and one page fetch. SMOKE_ONLY=w7bLadder runs it alone.
 */
export async function w7bLadderSuite(): Promise<void> {
  const EXPECTED_CHECKS = 8;
  let checked = 0;
  const ladderCheck = (label: string, cond: boolean) => {
    checked++;
    check(`W7b ladder: ${label}`, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+w7bl_${tag}@resend.dev`);
  await setPlan(who.org_id, "pro", owner);
  const orgSlug = ((await call(owner, "/api/orgs")) as { id: string; slug: string }[]).find((o) => o.id === who.org_id)?.slug ?? "";

  type Row = { id: string; slug: string };
  const comp = await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7b Ladder ${tag}`, visibility: "public" });
  const compRow = v1data<Row | undefined>(comp);
  const div = await v1(owner, `/api/v1/competitions/${compRow?.id}/divisions`, "POST", {
    name: "Singles ladder",
    sport_key: "generic",
    variant_key: "score",
    config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const divRow = v1data<Row | undefined>(div);
  const names = [1, 2, 3, 4, 5, 6].map((n) => `P${n}`);
  const added = await v1(owner, `/api/v1/divisions/${divRow?.id}/entrants`, "POST", names.map((name, i) => ({ kind: "individual", display_name: name, seed: i + 1 })));
  const idOf = new Map((v1data<{ id: string; display_name: string }[] | undefined>(added) ?? []).map((e) => [e.display_name, e.id]));
  const nameOf = new Map([...idOf].map(([name, id]) => [id, name]));
  const stage = await v1(owner, `/api/v1/divisions/${divRow?.id}/stages`, "POST", { seq: 1, kind: "ladder", name: "Ladder" });
  const stageId = v1data<{ id: string } | undefined>(stage)?.id ?? "";
  const started = await v1(owner, `/api/v1/divisions/${divRow?.id}/start`, "POST");

  type View = {
    settings: Record<string, number>;
    rungs: { entrant_id: string; rung: number; away: boolean }[];
    challenges: { fixture_id: string; reply_due_at: string | null }[];
  };
  const read = async () => v1data<View | undefined>(await v1(owner, `/api/v1/stages/${stageId}/ladder`));
  const orderOf = (view: View | undefined) => (view?.rungs ?? []).map((r) => nameOf.get(r.entrant_id)).join(" ");
  const challenge = (from: string, to: string) =>
    v1(owner, `/api/v1/stages/${stageId}/challenges`, "POST", { challenger_id: idOf.get(from), opponent_id: idOf.get(to) });
  const madeBy = (res: Awaited<ReturnType<typeof challenge>>) => v1data<{ fixture_id: string } | undefined>(res)?.fixture_id ?? "";

  const fresh = await read();
  const limits = fresh?.settings ?? {};
  ladderCheck(
    "six players stand in seed order on a started ladder, with the club limits (3 up, 1 sent, 1 received, 7 days)",
    comp.status === 201 && div.status === 201 && stage.status === 201 && started.status < 300 && orderOf(fresh) === "P1 P2 P3 P4 P5 P6" &&
      limits.challengeRange === 3 && limits.maxOpenSent === 1 && limits.maxOpenReceived === 1 && limits.rematchCooldownDays === 7,
  );

  const tooFar = await challenge("P6", "P1");
  ladderCheck(
    "P6 cannot challenge five rungs up (422 LADDER_CHALLENGE_OUT_OF_RANGE), and no challenge is made",
    tooFar.status === 422 && tooFar.json.error?.code === "LADDER_CHALLENGE_OUT_OF_RANGE" && (await read())?.challenges.length === 0,
  );

  const sent = await challenge("P5", "P2");
  const open = await read();
  ladderCheck(
    "P5 challenges P2 (201): one open challenge with a reply date, and nobody has moved",
    sent.status === 201 && open?.challenges.length === 1 && open.challenges[0].fixture_id === madeBy(sent) &&
      open.challenges[0].reply_due_at !== null && orderOf(open) === "P1 P2 P3 P4 P5 P6",
  );

  // The challenger is the home side, p1.
  const events = `/api/v1/fixtures/${madeBy(sent)}/events`;
  const start = await v1(owner, events, "POST", { expected_seq: 0, type: "core.start", payload: {} });
  const result = await v1(owner, events, "POST", { expected_seq: 1, type: "generic.result", payload: { p1Score: 3, p2Score: 1 } });
  const won = await read();
  ladderCheck(
    `P5 wins and takes rung 2; P2, P3 and P4 drop one (${orderOf(won)})`,
    start.status === 201 && result.status === 201 && orderOf(won) === "P1 P5 P2 P3 P4 P6" && won?.challenges.length === 0,
  );

  const second = await challenge("P6", "P3");
  const cancelled = await v1(owner, `/api/v1/stages/${stageId}/ladder/challenges/${madeBy(second)}/cancel`, "POST");
  const afterCancel = await read();
  const again = await challenge("P6", "P3");
  ladderCheck(
    "a cancelled challenge moves nobody, and the same two are matched again at once",
    second.status === 201 && cancelled.status === 200 && afterCancel?.challenges.length === 0 && orderOf(afterCancel) === "P1 P5 P2 P3 P4 P6" && again.status === 201,
  );

  const away = await v1(owner, `/api/v1/stages/${stageId}/ladder/away`, "POST", { entrant_id: idOf.get("P6"), away: true });
  const afterAway = await read();
  const fromAway = await challenge("P6", "P4");
  ladderCheck(
    "P6 is away: their open challenge is cancelled, they keep rung 6, and cannot challenge (422 LADDER_CHALLENGER_AWAY)",
    away.status === 200 && (v1data<{ cancelled_fixture_ids?: string[] } | undefined>(away)?.cancelled_fixture_ids ?? []).join() === madeBy(again) &&
      afterAway?.challenges.length === 0 && afterAway.rungs.some((r) => r.rung === 6 && r.entrant_id === idOf.get("P6") && r.away) &&
      fromAway.status === 422 && fromAway.json.error?.code === "LADDER_CHALLENGER_AWAY",
  );

  const left = await v1(owner, `/api/v1/entrants/${idOf.get("P2")}/withdraw`, "POST");
  const afterLeave = await read();
  const table = v1data<{ rows: { entrantId: string }[] } | undefined>(await v1(owner, `/api/v1/stages/${stageId}/standings`));
  const tableOrder = (table?.rows ?? []).map((r) => nameOf.get(r.entrantId)).join(" ");
  ladderCheck(
    `P2 leaves from rung 3 and everyone below moves up one (${orderOf(afterLeave)}); the standings agree (${tableOrder})`,
    left.status < 300 && orderOf(afterLeave) === "P1 P5 P3 P4 P6" && tableOrder === "P1 P5 P3 P4 P6",
  );

  const page = await html(newSession(), `/live/${orgSlug}/${compRow?.slug}/${divRow?.slug}?tab=standings`);
  // Each rung's own piece of the page, from its test id to the next one's: the name in it is who the public sees there.
  const rungs = page.body.split(/data-testid="ladder-rung-(?=\d+")/).slice(1);
  const shown = rungs.map((piece) => names.find((name) => piece.includes(`>${name}<`))).join(" ");
  ladderCheck(
    `the public page is 200 and shows the ladder in that order (${shown})`,
    page.status === 200 && page.body.includes('data-testid="public-ladder"') && shown === "P1 P5 P3 P4 P6",
  );

  check(`w7bLadder: all ${EXPECTED_CHECKS} counted checks ran (ran ${checked})`, checked === EXPECTED_CHECKS);
}
