// What /me's Ladders tab makes of a ladder before it draws it (W7b PR 2; owner's option A). Pure. No ladder rule is worked out here: who may be
// challenged, and what the reader may do now, is the server's answer (`myLadders`). This only says which of it goes where.
import type { MessageKey } from "@/lib/messages";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import type { MyLadder, MyLadderBlock, MyLadderChallenge } from "@/server/usecases/ladder-selfserve";

type Rung = MyLadder["rungs"][number];

/** Where a challenge stands for the reader: `asked` and `answer` wait on them, `play` is theirs to report, the others wait on somebody else. */
export type ChallengeStep = "asked" | "waiting" | "play" | "organiser" | "notStarted" | "scoring" | "answer" | "reported" | "disputed";

export function stepOf({ state }: Pick<MyLadder, "state">, c: MyLadderChallenge): ChallengeStep {
  if (c.can.accept) return "asked";
  if (c.can.answer) return "answer";
  if (c.match_status !== "scheduled") return "scoring";
  if (c.report !== null) return c.report.disputed_at === null ? "reported" : "disputed";
  if (c.status === "open") return "waiting";
  if (c.can.report) return "play";
  return state === "not_started" ? "notStarted" : "organiser";
}

/** The steps that wait for the reader's answer: they stand first on the card, and the tab counts them (`MyLadders.waiting`). */
export const waitsOnReader = (step: ChallengeStep): boolean => step === "asked" || step === "answer";

export const themOf = (c: MyLadderChallenge) => (c.sent ? c.opponent : c.challenger);

/** How far the short list reaches from the reader's rung. A ladder may allow a challenge a hundred rungs up; the whole ladder shows those. */
const NEAR = 8;

/** The rungs of the short list: who is in reach, the reader, the one below, and everybody they have a challenge with who stands near. */
export function windowOf({ rungs, mine, challenges }: MyLadder): { top: number; bottom: number } {
  const own = mine.flatMap(({ rung, reach }) => [rung - Math.min(Math.max(reach.length, 1), NEAR), rung + 1]);
  const met = challenges.flatMap((c) => [c.challenger.rung, c.opponent.rung]).filter((r) => r !== null && mine.some((m) => Math.abs(m.rung - r) <= NEAR)) as number[];
  return { top: Math.max(1, Math.min(...own, ...met)), bottom: Math.min(rungs.length, Math.max(...own, ...met)) };
}

/** What is said once above the rungs. Null on a finished ladder: the card says that it is over. */
export function ladderNotice({ state, mine }: MyLadder): "top" | "notStarted" | "locked" | "away" | "intro" | "sentLimit" | "nobody" | null {
  if (state === "finished") return null;
  const reach = mine.flatMap((m) => m.reach);
  if (reach.length === 0) return "top";
  if (state === "not_started") return "notStarted";
  const stops = (code: MyLadderBlock["code"]) => reach.some((r) => r.blocked?.code === code);
  if (stops(SCHEDULE_LOCKED_CODE)) return "locked";
  if (mine.every((m) => m.away)) return "away";
  if (reach.some((r) => r.blocked === null)) return "intro";
  return stops("LADDER_CHALLENGE_SENT_LIMIT") ? "sentLimit" : "nobody";
}

/** The reasons that stop the reader whoever they pick, and are said above the rungs. */
const SAID_ABOVE: readonly MyLadderBlock["code"][] = ["LADDER_NOT_STARTED", SCHEDULE_LOCKED_CODE, "LADDER_CHALLENGER_AWAY"];

/** What a rung is to the reader. `from`: which of their entries would send the challenge. */
export type RungSay = { kind: "me" | "yours" | "theirs" | "other" } | { kind: "free"; from: string } | { kind: "blocked"; block: MyLadderBlock };

export function rungSay({ mine, challenges }: MyLadder, { entrant_id, mine: isMine }: Rung): RungSay {
  if (isMine) return { kind: "me" };
  if (challenges.some((c) => c.sent && c.opponent.entrant_id === entrant_id)) return { kind: "yours" };
  if (challenges.some((c) => !c.sent && c.challenger.entrant_id === entrant_id)) return { kind: "theirs" };
  const inReach = mine.flatMap((m) => m.reach.filter((r) => r.entrant_id === entrant_id).map((r) => ({ from: m.entrant_id, blocked: r.blocked })));
  const free = inReach.find((r) => r.blocked === null);
  if (free) return { kind: "free", from: free.from };
  const why = inReach[0]?.blocked;
  return why && !SAID_ABOVE.includes(why.code) ? { kind: "blocked", block: why } : { kind: "other" };
}

/** What a result does to the ladder, in the reader's words: only a challenger who wins moves anybody (RB7-D9, D31). */
export function ladderEffect({ entrant_id, challenger, opponent }: MyLadderChallenge, winner: string | null): { key: MessageKey; vars: Record<string, string | number> } {
  if (winner === null) return { key: "ladder.out.level", vars: {} };
  const own = winner === entrant_id;
  const name = winner === challenger.entrant_id ? challenger.name : opponent.name;
  const takes = winner === challenger.entrant_id && opponent.rung !== null && challenger.rung !== null && challenger.rung > opponent.rung ? opponent.rung : null;
  if (takes !== null) return own ? { key: "me.ladder.out.youTake", vars: { n: takes } } : { key: "ladder.out.takes", vars: { name, n: takes } };
  return own ? { key: "me.ladder.out.youStay", vars: {} } : { key: "ladder.out.stays", vars: { name } };
}
