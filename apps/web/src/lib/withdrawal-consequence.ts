// W5 T8b Part 3 (X-WDT-10, owner ruling 289's condition: "clear instruction when DQ") — the plain copy a Disqualify shows
// BEFORE it is confirmed, on the pad's sanction ending and in the organiser's Entrants menu: which remaining matches are taken
// out, whether the played results stand or are removed under ruling 277's 50 percent rule with THIS entrant's own count, and
// whether it can be undone.
//
// The numbers are never worked out here. They come from the cascade's own decision (`decideTableWithdrawal`, read through
// `previewWithdrawal`, server/usecases/withdrawal-preview.ts) and travel on the wire as `WithdrawalPreview`; this module only
// turns one decision into message keys and their values. Pure, no I/O, no server import: the pad and the console both render it.
//
// Undo is Reinstate in every case a preview reaches, and what Reinstate then does is read from the code, not promised here:
// a league or group reverses the cascade exactly (RB5-W6, `reinstateTableEntrant`); a Swiss reinstate is an arrival who
// rejoins, rounds she missed scoring nothing (W3 T9, ruling 251); a knockout reinstate WAITS for the organiser to place her
// (W4 T11, `admitKnockoutLateEntrant`); a ladder reinstate comes back on the bottom rung (W7b, RB7-D25).
//
// A ladder is the one stage a departure touches before Start as well: it takes challenges from the day it is made, and the ones
// they sent or received are cancelled with no result (RB7-D26). So a preview may list a ladder with `started: false`.

/** How the stage settles her lines: a league or group under half played `expunge`s, at half or more (and every Swiss) the
 *  played results stand as an `award` and the rest walk over; a bracket walks her open lines over (`bracket_walkover`); a ladder cancels
 *  their open challenges, which nobody wins (`challenges_cancelled`). */
export type ConsequenceMode = "expunge" | "award" | "bracket_walkover" | "challenges_cancelled";
/** What Reinstate does afterwards, per stage kind (the file header). */
export type ConsequenceUndo = "restores" | "rejoins" | "waits" | "bottom_rung";

/** One stage of a preview, as `previewWithdrawal` returns it. */
export interface WithdrawalPreviewStage {
  stage_id: string;
  stage_kind: string;
  mode: ConsequenceMode;
  /** RB5-W4: her lines with a recorded result (an in-match disqualification's own match included). */
  played: number;
  /** played + pending. */
  scheduled: number;
  /** Her lines still to play, the ones the confirmation takes out. `opponent` is null for a seat not yet filled. */
  pending: { fixture_id: string; opponent: string | null; round_no: number }[];
  undo: ConsequenceUndo;
}

/** `GET /api/v1/entrants/{id}/withdrawal-preview` and `GET /api/v1/fixtures/{id}/withdrawal-preview`. */
export interface WithdrawalPreview {
  entrant_id: string;
  name: string;
  as: "withdrawn" | "disqualified";
  /** The division has started: before Start a departure is a plain status flip and no match is touched but a ladder's open challenges. */
  started: boolean;
  /** False when the write settles nothing beyond its own match: an entrant already departed, or a disqualification recorded in
   *  a bracket match (W4: the bracket's own forfeit). The confirmation then shows no consequence block. */
  cascade: boolean;
  stages: WithdrawalPreviewStage[];
  /** Present (true) when the answer leaves something out - an americano or mexicano stage (not previewed), a lucky loser who may take her
   *  seat, or a vacant final that becomes a double walkover. `withdrawalEffectOf` then says nothing specific. */
  partial?: true;
}

export const WITHDRAWAL_CONSEQUENCE_KEYS = [
  "withdrawal.consequence.title",
  "withdrawal.consequence.loading",
  "withdrawal.consequence.failed",
  "withdrawal.consequence.notStarted",
  "withdrawal.consequence.remaining",
  "withdrawal.consequence.remainingOne",
  "withdrawal.consequence.noRemaining",
  "withdrawal.consequence.item",
  "withdrawal.consequence.tbd",
  "withdrawal.consequence.expunge",
  "withdrawal.consequence.award",
  "withdrawal.consequence.swiss",
  "withdrawal.consequence.bracket",
  "withdrawal.consequence.challenges",
  "withdrawal.consequence.challengesOne",
  "withdrawal.consequence.challengeItem",
  "withdrawal.consequence.ladder",
  "withdrawal.consequence.undo.reinstate",
  "withdrawal.consequence.undo.rejoin",
  "withdrawal.consequence.undo.bracket",
  "withdrawal.consequence.undo.ladder",
  "withdrawal.consequence.undo.beforeStart",
] as const;
export type WithdrawalConsequenceKey = (typeof WITHDRAWAL_CONSEQUENCE_KEYS)[number];

export interface ConsequenceLine {
  key: WithdrawalConsequenceKey;
  vars: Record<string, string | number>;
  /** The remaining-matches line's list, one entry per match, joined by the renderer into `{list}`. */
  items?: { key: WithdrawalConsequenceKey; vars: Record<string, string | number> }[];
}

const UNDO_KEY: Record<ConsequenceUndo, WithdrawalConsequenceKey> = {
  restores: "withdrawal.consequence.undo.reinstate",
  rejoins: "withdrawal.consequence.undo.rejoin",
  waits: "withdrawal.consequence.undo.bracket",
  bottom_rung: "withdrawal.consequence.undo.ladder",
};

/** One stage's consequence: the remaining matches, the rule with her count, and the undo. */
export function withdrawalConsequence(name: string, stage: WithdrawalPreviewStage): ConsequenceLine[] {
  const n = stage.pending.length;
  if (stage.mode === "challenges_cancelled") {
    // A challenge has no round to name; an empty seat is a player deleted since, and says nothing.
    const against = stage.pending.flatMap((p) => (p.opponent === null ? [] : [{ key: "withdrawal.consequence.challengeItem" as const, vars: { opponent: p.opponent } }]));
    const challenges: ConsequenceLine =
      n === 0
        ? { key: "withdrawal.consequence.noRemaining", vars: { name } }
        : { key: n === 1 ? "withdrawal.consequence.challengesOne" : "withdrawal.consequence.challenges", vars: { n }, items: against };
    return [challenges, { key: "withdrawal.consequence.ladder", vars: { name } }, { key: UNDO_KEY[stage.undo], vars: {} }];
  }
  const items = stage.pending.map((p): NonNullable<ConsequenceLine["items"]>[number] =>
    p.opponent === null
      ? { key: "withdrawal.consequence.tbd", vars: { round: p.round_no } }
      : { key: "withdrawal.consequence.item", vars: { opponent: p.opponent, round: p.round_no } },
  );
  const remaining: ConsequenceLine =
    n === 0
      ? { key: "withdrawal.consequence.noRemaining", vars: { name } }
      : { key: n === 1 ? "withdrawal.consequence.remainingOne" : "withdrawal.consequence.remaining", vars: { n }, items };
  const counts = { name, played: stage.played, scheduled: stage.scheduled };
  const rule: ConsequenceLine =
    stage.mode === "bracket_walkover"
      ? { key: "withdrawal.consequence.bracket", vars: {} }
      : stage.stage_kind === "swiss"
        ? { key: "withdrawal.consequence.swiss", vars: { name, played: stage.played } }
        : { key: stage.mode === "expunge" ? "withdrawal.consequence.expunge" : "withdrawal.consequence.award", vars: counts };
  return [remaining, rule, { key: UNDO_KEY[stage.undo], vars: {} }];
}

/** The whole confirmation's lines for one preview: none when nothing beyond the match is settled, the not-started sentence
 *  before Start, else every stage's (a started entrant with no line left reads "no remaining matches"). */
export function previewConsequence(preview: WithdrawalPreview): ConsequenceLine[] {
  if (!preview.cascade) return [];
  const reinstate: ConsequenceLine = { key: "withdrawal.consequence.undo.reinstate", vars: {} };
  // Before Start there is no stage running to scope the undo to: Reinstate simply puts her back. A ladder in use is listed, before Start too.
  if (!preview.started && preview.stages.length === 0) return [{ key: "withdrawal.consequence.notStarted", vars: { name: preview.name } }, { key: "withdrawal.consequence.undo.beforeStart", vars: {} }];
  if (preview.stages.length === 0) return [{ key: "withdrawal.consequence.noRemaining", vars: { name: preview.name } }, reinstate];
  return preview.stages.flatMap((s) => withdrawalConsequence(preview.name, s));
}

const MODES: ReadonlySet<string> = new Set<ConsequenceMode>(["expunge", "award", "bracket_walkover", "challenges_cancelled"]);
const UNDOS: ReadonlySet<string> = new Set<ConsequenceUndo>(["restores", "rejoins", "waits", "bottom_rung"]);
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/** W5 T8b review m1: the wire answer is checked before it is trusted. A body that is not a preview (a proxy's page, an older
 *  server, a shape drift) reads as "could not be read" — the confirmation then keeps ruling 260's general body — rather than
 *  as a preview that settles nothing, which would show no consequence at all. */
export function isWithdrawalPreview(x: unknown): x is WithdrawalPreview {
  if (!isRecord(x)) return false;
  if (typeof x.entrant_id !== "string" || typeof x.name !== "string") return false;
  if (x.as !== "withdrawn" && x.as !== "disqualified") return false;
  if (typeof x.started !== "boolean" || typeof x.cascade !== "boolean" || !Array.isArray(x.stages)) return false;
  if (x.partial !== undefined && x.partial !== true) return false;
  return x.stages.every(
    (s: unknown) =>
      isRecord(s) && typeof s.stage_id === "string" && typeof s.stage_kind === "string" && typeof s.mode === "string" && MODES.has(s.mode) &&
      isCount(s.played) && isCount(s.scheduled) && typeof s.undo === "string" && UNDOS.has(s.undo) && Array.isArray(s.pending) &&
      s.pending.every(
        (p: unknown) => isRecord(p) && typeof p.fixture_id === "string" && (p.opponent === null || typeof p.opponent === "string") && isCount(p.round_no),
      ),
  );
}

type TFn = (key: string, vars?: Record<string, string | number>) => string;

/** The lines as sentences, in the reader's locale. A list joins its matches with the locale's own list format. */
export function consequenceSentences(lines: readonly ConsequenceLine[], t: TFn, locale = "en"): string[] {
  return lines.map((l) => {
    if (l.items === undefined) return t(l.key, l.vars);
    const parts = l.items.map((i) => t(i.key, i.vars));
    let list: string;
    try {
      list = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(parts);
    } catch {
      list = parts.join(", ");
    }
    return t(l.key, { ...l.vars, list });
  });
}

// --- the Withdraw dialog's one sentence (#254, owner decision D7: "played 2 of 4, so 2 matches become walkovers") -------------------------------------------

/** What a WITHDRAWAL does to this entrant's matches, summed over the stages the preview lists. `voided` is an under-half league or group (every
 *  match they touched is struck, as if they never entered); `walkovers` is everything else that changes (a table's remaining matches at half or more,
 *  every Swiss board, a bracket's open lines); `cancelled` is a ladder's open challenges, which nobody wins; `none` is a withdrawal that touches no match (before Start, or nothing left to play). */
export interface WithdrawalEffect {
  effect: "voided" | "walkovers" | "cancelled" | "none";
  /** Her matches with a recorded result. */
  played: number;
  /** Her matches so far: played + still to play. */
  total: number;
  /** The matches the effect names: all of `total` when voided, the ones still to play when walkovers or cancelled, 0 when none. */
  matches: number;
}

/**
 * The effect of withdrawing, from the cascade's own decision as `previewWithdrawal` carries it - never a count of this module's own.
 * Null where one plain sentence would not be true: the preview is `partial`, or two stages settle her in different ways (a league that voids and
 * a bracket that walks over), or it is an entrant who has already left. The caller then keeps the general words.
 */
export function withdrawalEffectOf(preview: WithdrawalPreview): WithdrawalEffect | null {
  // `cascade: false` is an entrant who has already left: the dialog is never offered for one, so there is no sentence to give.
  if (preview.partial === true || !preview.cascade) return null;
  let played = 0;
  let total = 0;
  let voided = 0;
  let walkovers = 0;
  let cancelled = 0;
  for (const s of preview.stages) {
    played += s.played;
    total += s.scheduled;
    if (s.mode === "expunge") voided += s.scheduled;
    else if (s.mode === "challenges_cancelled") cancelled += s.pending.length;
    else walkovers += s.pending.length;
  }
  if ([voided, walkovers, cancelled].filter((n) => n > 0).length > 1) return null;
  if (voided > 0) return { effect: "voided", played, total, matches: voided };
  if (walkovers > 0) return { effect: "walkovers", played, total, matches: walkovers };
  if (cancelled > 0) return { effect: "cancelled", played, total, matches: cancelled };
  return { effect: "none", played, total, matches: 0 };
}

type PluralFn = (key: string, count: number, vars?: Record<string, string | number>) => string;

/** The one sentence the Withdraw dialog shows for `preview`, or null when it cannot say (see `withdrawalEffectOf`). */
export function withdrawalEffectLine(preview: WithdrawalPreview, t: TFn, plural: PluralFn): string | null {
  const e = withdrawalEffectOf(preview);
  if (e === null) return null;
  if (e.effect === "none") return t(preview.started ? "withdrawal.consequence.noRemaining" : "withdrawal.consequence.notStarted", { name: preview.name });
  const vars = { name: preview.name, played: e.played, total: e.total };
  if (e.effect === "voided") return plural("withdrawal.effect.voided", e.matches, vars);
  if (e.effect === "cancelled") return plural("withdrawal.effect.cancelled", e.matches, vars);
  // Nothing played (a knockout or a Swiss before their first result): there are no results to say "stand".
  return plural(e.played === 0 ? "withdrawal.effect.unplayed" : "withdrawal.effect.walkovers", e.matches, vars);
}
