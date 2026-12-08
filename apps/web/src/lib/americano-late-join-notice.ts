// W7a app PR B Task 10 (R24 pick 6 "A"; RB7-O5, O6; Task 8 m3): the sentence the add form says BEFORE a late join into a drawn americano
// is saved - "Rounds 5–7 will be redrawn to seat Ivy Moreno. Rounds 1–4 stay as they are." - and whether the button reads "Add and redraw".
//
// The plan is the writer's own (`readAmericanoLateJoin`, server/usecases/americano-roster.ts: `lateJoinRound` and the session's last
// round), so the notice names the rounds the add will redraw. When every round has started (`firstRound > lastRound`) the server admits
// the player with `redrawn: null`: nothing is redrawn, so the form says there are no rounds left to redraw and the button stays "Add"
// (Task 8 m3: never "Rounds 8–7").
//
// No `server-only`: the Entrants panel reads it as the name is typed.

/** What an add would redraw - an americano's unstarted rounds, or a mexicano's round 1 before Start: the first round the joiner joins before, and the session's last round. */
export interface AmericanoLateJoinPlan {
  firstRound: number;
  lastRound: number;
}

/** What the add form reads (T15 F10, review m-13): an americano's redraw plan, or "mexicano" - a started mexicano redraws nothing (it draws a
 *  joiner in at its next round; before Start it has a plan, its round 1: T15 fix round 2, B-4), but seats one person per entry all the same, so its form owes the "pick one person" hint. */
export type AmericanoLateJoin = AmericanoLateJoinPlan | "mexicano";

type Msg = (key: never, vars?: Record<string, string | number>) => string;

export interface AmericanoLateJoinNotice {
  /** The sentence(s), in the reader's language. */
  text: string;
  /** True when the add redraws rounds: the submit reads "Add and redraw". */
  redraws: boolean;
}

/** The notice for `plan`, naming `name` (the typed entrant name; `theNewPlayer` when nothing is typed yet). */
export function americanoLateJoinNotice(plan: AmericanoLateJoinPlan, name: string, msg: Msg): AmericanoLateJoinNotice {
  const t = (key: string, vars?: Record<string, string | number>) => msg(key as never, vars);
  const who = name.trim() === "" ? t("entrants.americanoLate.theNewPlayer") : name.trim();
  const { firstRound: from, lastRound: to } = plan;
  if (from > to) return { text: t("entrants.americanoLate.noneLeft", { name: who }), redraws: false };
  const redrawn = from === to ? t("entrants.americanoLate.redrawOne", { round: from, name: who }) : t("entrants.americanoLate.redrawMany", { from, to, name: who });
  const kept = from - 1;
  const stay = kept === 0 ? "" : kept === 1 ? t("entrants.americanoLate.stayOne") : t("entrants.americanoLate.stayMany", { to: kept });
  return { text: stay === "" ? redrawn : `${redrawn} ${stay}`, redraws: true };
}
