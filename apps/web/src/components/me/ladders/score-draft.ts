// What a player has typed into the result form of a ladder match (score-form.tsx), and the score it makes. Pure. "me" is the side the reader
// plays for; the score that is sent has the challenger at home, so every function that reads or makes one is told which side sent the challenge.
//
// It judges no rule of a sport: whether a match can end at a score is the server's to say, and its refusal names the game. All this knows is which
// fields there are to fill in, and when the match is over.
import type { FinalScoreForm, FinalScoreInput, SetAsk, Side } from "@/lib/ladder/final-score";

export type Who = "me" | "them";
type FormOf<K extends FinalScoreForm["kind"]> = Extract<FinalScoreForm, { kind: K }>;

/** The text of each field, by its name:
 *  - a game or set: `me.0`, `them.0`; the points of its tie-break: `me.tb.0`, `them.tb.0`;
 *  - one total: `me.total`; its shoot-out: `me.so`;
 *  - an innings, in the order they were batted: `runs.0`, `wickets.0`, `overs.0`, `balls.0`; who batted first: `first`, "me" or "them";
 *  - who won, where that is all there is to say: `winner`, "me", "them" or "draw". */
export type Draft = Readonly<Record<string, string>>;

const typed = (draft: Draft, field: string) => (draft[field] ?? "").trim();
/** The number in a field; null while there is none. */
function num(draft: Draft, field: string): number | null {
  const text = typed(draft, field);
  return /^\d{1,3}$/.test(text) ? Number(text) : null;
}
const sideOf = (who: Who, sent: boolean): Side => ((who === "me") === sent ? "home" : "away");
const isWho = (text: string | undefined): text is Who => text === "me" || text === "them";

/** Both sides' numbers of one row, home the challenger; null until both are there. */
function pair(draft: Draft, field: (who: Who) => string, sent: boolean): { home: number; away: number } | null {
  const [me, them] = [num(draft, field("me")), num(draft, field("them"))];
  if (me === null || them === null) return null;
  return sent ? { home: me, away: them } : { home: them, away: me };
}

/** A tennis set that ended a game apart at the top went to a tie-break. */
const hadTiebreak = ({ tiebreakAt, matchTiebreak }: SetAsk, a: number, b: number): boolean =>
  tiebreakAt !== null && !matchTiebreak && Math.max(a, b) === tiebreakAt + 1 && Math.min(a, b) === tiebreakAt;

export interface SetRow {
  /** Which game or set, from 0. */
  i: number;
  ask: SetAsk;
  /** It asks the points of its tie-break too. */
  tiebreak: boolean;
}

/** The games or sets to show: the fewest that can end the match, then one more each time those before it leave it open. One that holds something
 *  stays, whatever the score now says: what is sent is what is on the screen. */
export function setRows(form: FormOf<"sets">, draft: Draft): SetRow[] {
  const need = Math.floor(form.bestOf / 2) + 1;
  const rows: SetRow[] = [];
  const won = { me: 0, them: 0 };
  let open = true;
  for (const [i, ask] of form.sets.entries()) {
    const holds = typed(draft, `me.${i}`) !== "" || typed(draft, `them.${i}`) !== "";
    if (i >= need && !open && !holds) break;
    const [me, them] = [num(draft, `me.${i}`), num(draft, `them.${i}`)];
    rows.push({ i, ask, tiebreak: me !== null && them !== null && hadTiebreak(ask, me, them) });
    if (me !== null && them !== null && me !== them) won[me > them ? "me" : "them"]++;
    open = open && me !== null && them !== null && won.me < need && won.them < need;
  }
  return rows;
}

/** A level score that the match does not end at: the shoot-out is asked too. */
export function asksShootout(form: FormOf<"totals">, draft: Draft): boolean {
  const [me, them] = [num(draft, "me.total"), num(draft, "them.total")];
  return form.shootout && me !== null && me === them;
}

/** The score that was typed, or null while a field it needs is empty. `sent`: the reader's side sent the challenge. */
export function scoreOf(form: FinalScoreForm, draft: Draft, sent: boolean): FinalScoreInput | null {
  switch (form.kind) {
    case "winner":
      if (draft.winner === "draw") return form.draw ? { kind: "winner", winner: null } : null;
      return isWho(draft.winner) ? { kind: "winner", winner: sideOf(draft.winner, sent) } : null;

    case "totals": {
      const total = pair(draft, (who) => `${who}.total`, sent);
      if (total === null || !asksShootout(form, draft)) return total && { kind: "totals", ...total };
      const shootout = pair(draft, (who) => `${who}.so`, sent);
      return shootout && { kind: "totals", ...total, shootout };
    }

    case "sets": {
      const rows = setRows(form, draft);
      const last = rows.findLastIndex(({ i }) => typed(draft, `me.${i}`) !== "" || typed(draft, `them.${i}`) !== "");
      const sets: Extract<FinalScoreInput, { kind: "sets" }>["sets"] = [];
      for (const { i, tiebreak } of rows.slice(0, last + 1)) {
        const games = pair(draft, (who) => `${who}.${i}`, sent);
        const points = tiebreak ? pair(draft, (who) => `${who}.tb.${i}`, sent) : undefined;
        if (games === null || points === null) return null;
        sets.push(points === undefined ? games : { ...games, tiebreak: points });
      }
      return sets.length === 0 ? null : { kind: "sets", sets };
    }

    case "innings": {
      const [first, second] = [0, 1].map((i) => {
        const [runs, wickets, overs] = [num(draft, `runs.${i}`), num(draft, `wickets.${i}`), num(draft, `overs.${i}`)];
        const balls = typed(draft, `balls.${i}`) === "" ? 0 : num(draft, `balls.${i}`);
        if (runs === null || wickets === null || overs === null || balls === null || balls >= form.ballsPerOver) return null;
        return { runs, wickets, balls: overs * form.ballsPerOver + balls };
      });
      if (!isWho(draft.first) || !first || !second) return null;
      return { kind: "innings", battedFirst: sideOf(draft.first, sent), innings: [first, second] };
    }
  }
}

/** The fields a score fills in, `scoreOf` the other way round: a reporter who changes their score starts from what they sent. */
export function draftOf(form: FinalScoreForm, score: FinalScoreInput, sent: boolean): Draft {
  const whoOf = (side: Side): Who => ((side === "home") === sent ? "me" : "them");
  /** Both sides' numbers of one row: `pair`, the other way round. */
  const row = (field: (who: Who) => string, { home, away }: { home: number; away: number }): Draft => ({
    [field(whoOf("home"))]: String(home),
    [field(whoOf("away"))]: String(away),
  });
  switch (score.kind) {
    case "winner":
      return { winner: score.winner === null ? "draw" : whoOf(score.winner) };
    case "totals":
      return { ...row((who) => `${who}.total`, score), ...(score.shootout && row((who) => `${who}.so`, score.shootout)) };
    case "sets":
      return Object.assign(
        {},
        ...score.sets.map((set, i) => ({ ...row((who) => `${who}.${i}`, set), ...(set.tiebreak && row((who) => `${who}.tb.${i}`, set.tiebreak)) })),
      ) as Draft;
    case "innings": {
      if (form.kind !== "innings") return {};
      const { ballsPerOver } = form;
      const typed = score.innings.map(({ runs, wickets, balls }, i) => ({
        [`runs.${i}`]: String(runs),
        [`wickets.${i}`]: String(wickets),
        [`overs.${i}`]: String(Math.floor(balls / ballsPerOver)),
        [`balls.${i}`]: String(balls % ballsPerOver),
      }));
      return { first: whoOf(score.battedFirst), ...typed[0], ...typed[1] };
    }
  }
}

const ahead = (home: number, away: number): Side | null => (home === away ? null : home > away ? "home" : "away");

/** Who won at this score, null for a level match that stands as a draw, undefined while the score does not end the match. */
export function winnerOf(form: FinalScoreForm, score: FinalScoreInput): Side | null | undefined {
  /** What a level match is. */
  const level = form.draw ? null : undefined;
  switch (score.kind) {
    case "winner":
      return score.winner ?? level;
    case "totals":
      return ahead(score.home, score.away) ?? (score.shootout ? (ahead(score.shootout.home, score.shootout.away) ?? undefined) : level);
    case "sets": {
      if (form.kind !== "sets") return undefined;
      const won = score.sets.map((s) => ahead(s.home, s.away));
      const [home, away] = (["home", "away"] as const).map((side) => won.filter((w) => w === side).length) as [number, number];
      if (Math.max(home, away) > form.bestOf / 2) return ahead(home, away) ?? undefined;
      return home + away === form.bestOf ? level : undefined;
    }
    case "innings": {
      const [first, second] = score.innings;
      const [home, away] = score.battedFirst === "home" ? [first, second] : [second, first];
      return ahead(home.runs, away.runs) ?? level;
    }
  }
}
