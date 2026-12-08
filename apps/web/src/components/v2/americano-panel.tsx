"use client";

// Americano / Mexicano console (Jul3/08 §3): the rotation grid, each court a door to its scorer, and a live personal-points leaderboard.
//
// W7a app PR A Task 11 (RB7-L4a, L7, B4, B8, O1 action, R4; OWNER 330 picks 2-4): the session settings card above the round grid (pick 2),
// the standings as two-line rows at every width with the tie line under them (pick 3), and the court row's no-show checklist (pick 4).
// Every refusal is said off its code through `americanoErrorText` (RB7-R4), never the server's English.
//
// W7a app PR B Task 5 (RB7-S1, S6; R24 pick 1 "A", owner 332): the panel scores NOTHING itself. A court row is a link to the sport's own scorer
// (the fixture's page, by its number) with a "Score" chip - "Open" once the court is settled - so every point goes through the sport's own
// events and the one table reads them (RB7-S2). The old in-grid score boxes, which posted the catch-all sport's result card to every sport,
// are gone.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { americanoErrorMessage, americanoErrorText } from "@/lib/americano-error";
import { TIE_LINE_KEY, type StandingsRow } from "@/lib/americano-standings";
import type { AmericanoSettings, ByeCredit, MatchLength } from "@/lib/americano-settings";
import { ROUND_MINUTES } from "@/lib/round-minutes";
import { americanoRoundsHint, americanoRoundsShape } from "@/lib/americano-rounds-hint";
import { AMERICANO_ROUNDS, americanoCourtsMax } from "@/lib/americano-setup-refusals";
import { venueNoun, venueWords } from "@/lib/venue";
import type { MessageKey } from "@/lib/messages";

/** A failure as it happened — the server's own sentence, or the KEY of the
 *  fallback when the throw carried none — translated at render. Storing the
 *  translated string made `load` read `msg`, and `load` is the mount effect's
 *  only dep: listing `msg` would re-run the fetch whenever the copy catalog
 *  object changes, and leaving it out kept a stale catalog's sentence. */
type Failure = ({ text: string } | { key: MessageKey }) & { cause?: unknown };
const failureOf = (err: unknown, fallback: MessageKey): Failure =>
  err instanceof Error ? { text: err.message, cause: err } : { key: fallback };

interface Team {
  entrant_id: string;
  label: string;
  score: number | null;
  /** The persons seated on this side (the no-show checklist). */
  players?: { person_id: string; name: string }[];
}
interface Match {
  fixture_id: string;
  /** The fixture's number in its division, and the address of the sport's own scorer for it (the view builds it). */
  fixture_no: number;
  href: string;
  /** Voided with a withdrawal's expunge: the court is no match any more, so it has no door. */
  expunged: boolean;
  /** B4 batch-fix (I-2): the table could not read this court - it counts nothing, and the row says so (the door stays, to check it). */
  unreadable?: string | null;
  /** T15 F10 (m-10): a walkover stands here, forfeited or finalized since. */
  walkover?: boolean;
  court: number;
  status: string;
  team1: Team;
  team2: Team;
}
interface Round {
  round_no: number;
  matches: Match[];
}
/** App PR B Task 8 (RB7-O5, O8): a player whose field is not the whole session (the view's `field_changes`). */
export interface FieldChange {
  person_id: string;
  joined_before_round: number;
  left_after_round: number | null;
  returned_before_round: number | null;
}
interface View {
  stage_id: string;
  mode: "americano" | "mexicano";
  settings: AmericanoSettings;
  /** T15 F10 (m-6): the server's own answer to "would a settings Save be refused now". */
  settings_locked?: boolean;
  rounds: Round[];
  leaderboard: StandingsRow[];
  /** App PR B Task 8/10 (RB7-O5, O8; R24 pick 5): the "joined round N" / "left after round N" chips. Absent from an older reply. */
  field_changes?: FieldChange[];
  /** App PR B Task 10 (RB7-A6; R24 pick 4): the Rounds stepper's inputs. Null `planned_rounds`: a mexicano (no round count). */
  planned_rounds?: number | null;
  court_count?: number | null;
  field_size?: number;
}

export function AmericanoPanel({ stageId, sportKey, canEdit, revision }: { stageId: string; /** The division's sport: the panel says that sport's word for the playing area (a table in table tennis, a board in carrom). */ sportKey: string; canEdit: boolean; /** The stage's fixtures as the page last read them (id + status): a change - Draw next round on the rail, a score elsewhere - reloads the view. */ revision?: string }) {
  const msg = useMsg();
  const router = useRouter();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<Failure | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await apiV1<View>(`/api/v1/stages/${stageId}/americano`));
      setError(null); // a good read ends an earlier failure's alert
    } catch (err) {
      // The view has no plan gate (W7a RB7-R5: a stage that stands reads for a denied org too), so every failure is said
      // as it happened.
      setError(failureOf(err, "americano.failedLoad"));
    }
  }, [stageId]);

  /** A court changed here (a score, a no-show): refresh the page, so the rail's door reads the same fixtures. The page's `revision` then moves and
   *  the effect below reloads the table once; with no `revision` to wait for (a caller that passes none) the table is reloaded here instead. */
  const changed = useCallback(async () => {
    router.refresh();
    if (revision === undefined) await load();
  }, [load, router, revision]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, revision]);

  // A coded americano refusal is said in the reader's language off its code (RB7-R4); anything else keeps its own sentence.
  const failureText =
    error === null ? null : ((error.cause !== undefined ? americanoErrorText(error.cause, msg) : null) ?? ("text" in error ? error.text : msg(error.key)));
  if (failureText !== null && !view)
    return <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{failureText}</p>;
  if (!view) return <p className="text-sm text-slate-500">{msg("americano.loading")}</p>;

  return (
    <div className="mb-6 space-y-4" aria-label={msg("americano.rotationAria")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-slate-900">{msg("americano.rotation")}</h2>
        <span className="chip capitalize">{view.mode}</span>
        {/* RB7-T6 (app PR B Task 10): a timed session shows its round length - shown, never timed (no product clock). */}
        {view.settings.matchLength === "timed" && view.settings.roundMinutes !== null && (
          <span className="chip" data-testid="americano-round-length">
            {msg("americano.roundLength", { minutes: view.settings.roundMinutes })}
          </span>
        )}
        <span className="text-xs text-slate-400">{msg("americano.subtitle")}</span>
      </div>

      {failureText !== null && (
        <p role="alert" data-testid="americano-error" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {failureText}
        </p>
      )}

      <SettingsCard
        stageId={stageId}
        sportKey={sportKey}
        settings={view.settings}
        locked={view.settings_locked === true}
        canEdit={canEdit}
        onSaved={load}
        plan={{
          // A mexicano has no round count (RB7-E8): its plan carries courts only.
          rounds: view.mode === "americano" ? (view.planned_rounds ?? null) : null,
          courts: view.court_count ?? null,
          players: view.field_size ?? 0,
          drawn: view.rounds.length > 0,
        }}
      />

      {view.leaderboard.length > 0 && (
        <Standings rows={view.leaderboard} fieldChanges={view.field_changes ?? []} lastRound={view.mode === "americano" ? (view.planned_rounds ?? null) : null} />
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
        {view.rounds.map((round) => (
          <section key={round.round_no} className="card min-w-0 p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-700">{msg("schedule.round", { n: round.round_no })}</h3>
            <ul className="space-y-3">
              {round.matches.map((m) => (
                <MatchRow
                  key={m.fixture_id}
                  match={m}
                  sportKey={sportKey}
                  canEdit={canEdit}
                  onRecorded={changed}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * One court of a round (RB7-S1; R24 pick 1 "A"): the whole score area is a link to the sport's own scorer at this fixture's number, with a
 * "Score" chip - "Open" for a settled court and for a reader who cannot edit. A cancelled or expunged court is no match and has no door.
 * Both pairs sit one above the other so the row holds at 320px with a long pair name; the points are the table's own read of the court.
 */
export function MatchRow({ match, sportKey, canEdit, onRecorded }: { match: Match; sportKey: string; canEdit: boolean; onRecorded: () => Promise<void> }) {
  const msg = useMsg();
  const venue = venueWords(msg, venueNoun(sportKey));
  const walkover = match.walkover === true || match.status === "forfeited";
  const decided = match.status === "decided" || match.status === "finalized";
  // A cancelled or expunged court is no match: no door. A court still to play (the no-show statuses, a walkover apart) says Score to an editor.
  const hasDoor = !match.expunged && match.status !== "cancelled";
  const chip = canEdit && NO_SHOW_STATUSES.has(match.status) && match.status !== "forfeited" ? msg("americano.score") : msg("americano.open");
  // WCAG 2.5.3: the accessible name carries the visible chip word (Score or Open) and, where the row shows a result, the result.
  const names = { venue: venue.singular, n: match.court, home: match.team1.label, away: match.team2.label };
  const toScore = chip === msg("americano.score");
  const linkName =
    match.team1.score !== null && match.team2.score !== null
      ? msg(toScore ? "americano.scoreLinkLiveAria" : "americano.openLinkResultAria", { ...names, a: match.team1.score, b: match.team2.score })
      : msg(toScore ? "americano.scoreLinkAria" : "americano.openLinkAria", names);
  const pair = (team: Team) => (
    <span className="flex min-w-0 items-baseline justify-between gap-3">
      {/* Fix round 1 (m8): a pair's label is "A / B"; each name is a unit that wraps whole to the next line and, when one name is
          wider than the row (a 30-letter surname at 320px), ends in an ellipsis with the full name as its title - never a mid-word
          break ("Featherstonehaug / h"). */}
      <span className="min-w-0 font-medium text-slate-800" data-role="americano-pair-label">
        {team.label.split(" / ").map((name, i) => (
          <span key={i}>
            {i > 0 && " / "}
            <span className="inline-block max-w-full truncate align-bottom" title={name}>
              {name}
            </span>
          </span>
        ))}
      </span>
      <span className="w-8 shrink-0 text-right font-semibold tabular-nums text-slate-700">{team.score ?? "–"}</span>
    </span>
  );
  const body = (
    <>
      <span className="min-w-0 flex-1 space-y-1 text-sm">
        {pair(match.team1)}
        {pair(match.team2)}
      </span>
      {hasDoor && <span className="chip shrink-0 self-center">{chip}</span>}
    </>
  );

  return (
    <li className="min-w-0 rounded-md border border-slate-100 p-2" data-fixture-no={match.fixture_no}>
      <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
        {msg("americano.court", { venue: venue.singularCap, n: match.court })}
        {/* Fix round 1 (m2): an unreadable court is not shown as scored - its red line below says what it is. */}
        {decided && !walkover && match.unreadable == null && <span className="text-emerald-600">{msg("americano.scored")}</span>}
        {walkover && <span className="text-amber-700">{msg("americano.walkover")}</span>}
      </div>
      {match.unreadable != null && (
        <p data-testid={`americano-unreadable-${match.fixture_id}`} className="mb-1 break-words text-xs text-red-600">
          {msg("americano.courtUnreadable")}
        </p>
      )}
      {hasDoor ? (
        <a
          href={match.href}
          data-testid={`americano-score-${match.fixture_id}`}
          aria-label={linkName}
          className="flex min-h-11 min-w-0 items-stretch gap-3 rounded-md px-1 py-1 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-600"
        >
          {body}
        </a>
      ) : (
        <div className="flex min-w-0 items-stretch gap-3 px-1 py-1">{body}</div>
      )}
      {canEdit && NO_SHOW_STATUSES.has(match.status) && !match.expunged && <NoShowControl match={match} onRecorded={onRecorded} />}
    </li>
  );
}

/** Whether a court can still take a no-show: not yet played out. The server refuses a settled one by name (NO_SHOW_ALREADY_SETTLED). */
const NO_SHOW_STATUSES: ReadonlySet<string> = new Set(["scheduled", "in_play", "forfeited"]);

/** One decimal, as the table shows a credited total and the credit (L4a: a total with no credit carries no decimal). */
const oneDecimal = (n: number) => n.toFixed(1);

/**
 * The standings (RB7-L1..L7; owner pick 3 "B"): two-line rows at every width - line 1 the place, the name and the total, line 2 Diff,
 * Won, Games and Byes - with the tie line printed under them. A shared place reads "2=". The total shows one decimal only when a credit
 * sits in it (L4a), with the credit named beside it ("incl. 10.5 avg", B8); Byes shows byes only (credits are never shown as byes).
 */
export function Standings({
  rows,
  fieldChanges = [],
  lastRound = null,
}: {
  rows: readonly StandingsRow[];
  fieldChanges?: readonly FieldChange[];
  /** An americano's night of rounds (`planned_rounds`): a "joined round N" past it names no round (fix round 1, I-2). Null: no bound (a
   *  mexicano's next round is still to be drawn). */
  lastRound?: number | null;
}) {
  const msg = useMsg();
  const changeOf = new Map(fieldChanges.map((c) => [c.person_id, c]));
  return (
    <section className="card p-4" aria-label={msg("americano.leaderAria")} data-testid="americano-standings">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{msg("americano.personalPoints")}</h3>
      <ol className="divide-y divide-slate-100">
        {rows.map((l) => (
          <li key={l.person_id} data-testid={`americano-row-${l.person_id}`} data-place={l.place} data-shared={l.shared ? "" : undefined} className="min-w-0 py-2">
            <div className="flex min-w-0 items-baseline gap-3">
              <span data-testid={`americano-place-${l.person_id}`} className="w-8 shrink-0 text-sm tabular-nums text-slate-400">
                {l.shared ? `${l.place}=` : l.place}
              </span>
              {/* R24 pick 5 "A" (app PR B Task 10; RB7-L6, O5, O8): the reason sits on the row it explains - a chip beside the name,
                  wrapping under it on a phone. The leaver's row stays, ranked by its points (O8). */}
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <span title={l.name} className="min-w-0 max-w-full truncate text-sm font-medium text-slate-900">{l.name}</span>
                <RowChips row={l} change={changeOf.get(l.person_id)} lastRound={lastRound} />
              </span>
              <span className="shrink-0 text-right">
                <span data-testid={`americano-total-${l.person_id}`} className="text-sm font-semibold tabular-nums text-purple-700">
                  {l.credit > 0 ? oneDecimal(l.total) : l.total}
                </span>
                {l.credit > 0 && (
                  <span
                    data-testid={`americano-credit-${l.person_id}`}
                    title={msg("americano.creditTitle", { points: oneDecimal(l.credit) })}
                    className="ml-1.5 text-xs text-slate-500"
                  >
                    {msg("americano.credit", { points: oneDecimal(l.credit) })}
                  </span>
                )}
              </span>
            </div>
            <dl className="mt-0.5 flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 pl-11 text-xs text-slate-500">
              <Stat label={msg("americano.diff")} value={l.diff > 0 ? `+${l.diff}` : String(l.diff)} />
              <Stat label={msg("americano.won")} value={String(l.won)} />
              <Stat label={msg("americano.games")} value={String(l.games)} />
              <Stat label={msg("americano.byes")} value={String(l.byes)} />
            </dl>
          </li>
        ))}
      </ol>
      <p data-testid="americano-tie-line" className="mt-3 text-xs text-slate-500">
        {msg(TIE_LINE_KEY)}
      </p>
    </section>
  );
}

/** The row's chips (R24 pick 5 "A"): "split by draw seed" (RB7-L6: the mexicano draw split this still-shared place by the stored seed),
 *  "left after round N" (RB7-O8, a recorded leave), "joined round N" (RB7-O5: a late joiner, round N its first). */
function RowChips({ row, change, lastRound }: { row: StandingsRow; change: FieldChange | undefined; lastRound: number | null }) {
  const msg = useMsg();
  const chip = "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4";
  return (
    <>
      {row.split && (
        <span data-testid={`americano-row-split-${row.person_id}`} className={`${chip} border-purple-200 bg-purple-50 text-purple-800`}>
          {msg("americano.row.split")}
        </span>
      )}
      {change !== undefined && change.left_after_round != null && (
        <span data-testid={`americano-row-left-${row.person_id}`} className={`${chip} border-slate-200 bg-slate-50 text-slate-700`}>
          {msg("americano.row.left", { round: change.left_after_round })}
        </span>
      )}
      {change !== undefined && change.joined_before_round > 1 && (lastRound === null || change.joined_before_round <= lastRound) && (
        <span data-testid={`americano-row-joined-${row.person_id}`} className={`${chip} border-emerald-200 bg-emerald-50 text-emerald-800`}>
          {msg("americano.row.joined", { round: change.joined_before_round })}
        </span>
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1">
      <dt>{label}</dt>
      <dd className="font-medium tabular-nums text-slate-700">{value}</dd>
    </div>
  );
}

/** R24 pick 3 "B": the round-minutes chips. A timed session opens at 12 (class 19: what the control OPENS AT is pinned). */
export const ROUND_MINUTE_CHIPS = [10, 12, 15, 20] as const;
export const ROUND_MINUTES_OPENING = 12;

/** The Courts and Rounds steppers' inputs (app PR B Task 10, R24 pick 4 "A"; fix round 1, I-3): the stored round count (null: a mexicano,
 *  which has none), the stored courts (`config.courtCount`; null: none stored) and the players. */
export interface RoundsPlan {
  rounds: number | null;
  courts: number | null;
  players: number;
  /** True once Generate has drawn the rounds: the count and the courts are then read-only (AMERICANO_ROUNDS_DRAWN, AMERICANO_COURTS_DRAWN). */
  drawn: boolean;
}

/** What the Courts stepper OPENS AT (class 19): the stored courts; none stored, what Generate would draw on (`generators.ts`: one court
 *  per four players, at least one). Fix round 2 (N1): never above the stepper's own top - courts stored for a bigger field (the builder
 *  plans 32 on 8; 12 sign up) open at the courts 12 fill, which is what the engine draws on (it caps at ⌊n/4⌋ too). */
export function americanoCourtsOpening(plan: RoundsPlan): number {
  const max = americanoCourtsMax(plan.players);
  return Math.min(plan.courts ?? max, max);
}

/**
 * The session settings (RB7-B4; owner pick 2 "A"): a card above the round grid - the bye credit and the round format. A new stage reads its
 * defaults (own average, play the game out). Editable until round 1 starts; then read-only with the reason (class 19: pin what it opens at).
 * App PR B Task 10 (RB7-T1; R24 picks 3, 4): Timed rounds is live - picking it asks the round's minutes on chips 10 · 12 · 15 · 20 · Other
 * (5-120), opening at 12 (or the stored length); an americano also sets its number of rounds on a stepper whose plain-words line says what
 * that number gives ("11 rounds: everyone partners everyone once"), read off the engine's own draw (`americanoRoundsShape`).
 */
export function SettingsCard({
  stageId,
  sportKey,
  settings,
  locked,
  canEdit,
  onSaved,
  plan = null,
}: {
  stageId: string;
  sportKey: string;
  settings: AmericanoSettings;
  locked: boolean;
  canEdit: boolean;
  onSaved: () => Promise<void>;
  plan?: RoundsPlan | null;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const venue = venueWords(msg, venueNoun(sportKey));
  const [byeCredit, setByeCredit] = useState<ByeCredit>(settings.byeCredit);
  const [matchLength, setMatchLength] = useState<MatchLength>(settings.matchLength);
  const [minutes, setMinutes] = useState<number>(settings.roundMinutes ?? ROUND_MINUTES_OPENING);
  const [otherOpen, setOtherOpen] = useState<boolean>(
    settings.roundMinutes !== null && !(ROUND_MINUTE_CHIPS as readonly number[]).includes(settings.roundMinutes),
  );
  const [otherText, setOtherText] = useState<string>(otherOpen ? String(settings.roundMinutes) : "");
  const [rounds, setRounds] = useState<number>(plan?.rounds ?? 1);
  const courtsOpening = plan === null ? null : americanoCourtsOpening(plan);
  // T15 F9 (review m-9): what the organiser pressed, null until they do. The shown count is fitted to the players, the stored choice is not:
  // courts chosen for a bigger field are still there when it arrives (Generate fits them to the field itself).
  const [pickedCourts, setPickedCourts] = useState<number | null>(null);
  const courtsMax = plan === null ? 1 : americanoCourtsMax(plan.players);
  const courts = Math.min(pickedCourts ?? courtsOpening ?? 1, courtsMax);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const editable = canEdit && !locked;
  const roundsEditable = editable && plan !== null && !plan.drawn;
  const roundsShown = plan !== null && plan.rounds !== null;
  // The courts to save: only what the stepper moved, and only while nothing is drawn (then the courts are the draw's, AMERICANO_COURTS_DRAWN).
  const courtsMoved = roundsEditable && pickedCourts !== null && courts !== courtsOpening;
  const timed = matchLength === "timed";
  const otherValue = Number(otherText);
  const otherValid = Number.isInteger(otherValue) && otherValue >= ROUND_MINUTES.min && otherValue <= ROUND_MINUTES.max;
  const minutesValid = !timed || !otherOpen || otherValid;
  const chosenMinutes = timed ? (otherOpen ? (otherValid ? otherValue : null) : minutes) : null;
  const dirty =
    byeCredit !== settings.byeCredit ||
    matchLength !== settings.matchLength ||
    (timed && chosenMinutes !== settings.roundMinutes) ||
    (roundsShown && rounds !== plan.rounds) ||
    courtsMoved;

  async function save() {
    setBusy(true);
    setResult(null);
    try {
      const json: Record<string, unknown> = { byeCredit, matchLength };
      if (timed && chosenMinutes !== null) json.roundMinutes = chosenMinutes;
      if (roundsShown && rounds !== plan.rounds) json.rounds = rounds;
      if (courtsMoved) json.courtCount = courts;
      await apiV1(`/api/v1/stages/${stageId}`, { method: "PATCH", json });
      setResult({ ok: true, text: msg("americano.settings.saved") });
      await onSaved();
    } catch (err) {
      setResult({ ok: false, text: americanoErrorMessage(err, msg, "americano.settings.failed") });
    } finally {
      setBusy(false);
    }
  }

  const option = (name: string, value: string, checked: boolean, label: string, onChange: () => void) => (
    <label key={value} className={`flex min-h-11 items-center gap-2 text-sm ${editable ? "cursor-pointer text-slate-800" : "text-slate-500"}`}>
      <input
        type="radio"
        name={`${name}-${stageId}`}
        value={value}
        checked={checked}
        disabled={!editable}
        onChange={onChange}
        className="h-4 w-4 accent-purple-600"
      />
      <span className="min-w-0">{label}</span>
    </label>
  );

  const chip = (on: boolean) =>
    `inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 text-sm font-medium ${
      on ? "border-purple-600 bg-purple-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-purple-400"
    } disabled:opacity-60`;

  // The Rounds hint reads the courts the stepper shows now (fix round 1, I-3): the engine's own draw on that many courts.
  const shape = roundsShown ? americanoRoundsShape(plan.players, courts) : null;
  const hint = shape === null ? null : americanoRoundsHint(shape, rounds);

  return (
    <section className="card p-4" data-testid="americano-settings" data-locked={locked ? "" : undefined} aria-label={msg("americano.settings.title")}>
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{msg("americano.settings.title")}</h3>
      <div className="grid gap-x-8 gap-y-3 md:grid-cols-2">
        <fieldset className="min-w-0" disabled={!editable}>
          <legend className="mb-1 text-xs font-medium text-slate-600">{msg("americano.settings.byeCredit")}</legend>
          {option("bye", "average", byeCredit === "average", msg("americano.settings.byeCredit.average"), () => setByeCredit("average"))}
          {option("bye", "none", byeCredit === "none", msg("americano.settings.byeCredit.none"), () => setByeCredit("none"))}
        </fieldset>
        <fieldset className="min-w-0" disabled={!editable}>
          <legend className="mb-1 text-xs font-medium text-slate-600">{msg("americano.settings.matchLength")}</legend>
          {option("len", "game_out", matchLength === "game_out", msg("americano.settings.matchLength.game_out"), () => setMatchLength("game_out"))}
          {option("len", "timed", matchLength === "timed", msg("americano.settings.matchLength.timed"), () => setMatchLength("timed"))}
        </fieldset>
      </div>
      {timed && (
        <fieldset className="mt-3 min-w-0" disabled={!editable} data-testid="americano-round-minutes" data-minutes={chosenMinutes ?? ""}>
          <legend className="mb-1 text-xs font-medium text-slate-600">{msg("americano.settings.roundMinutes")}</legend>
          <div className="flex flex-wrap gap-2">
            {ROUND_MINUTE_CHIPS.map((m) => {
              const on = !otherOpen && minutes === m;
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={on}
                  data-testid={`americano-round-minutes-${m}`}
                  className={chip(on)}
                  onClick={() => {
                    setOtherOpen(false);
                    setMinutes(m);
                  }}
                >
                  {m}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={otherOpen}
              data-testid="americano-round-minutes-other"
              className={chip(otherOpen)}
              onClick={() => {
                setOtherOpen(true);
                if (otherText === "") setOtherText(String(minutes));
              }}
            >
              {msg("americano.settings.roundMinutes.other")}
            </button>
          </div>
          {otherOpen && (
            <label className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-sm text-slate-700">
              <span>{msg("americano.settings.roundMinutes.otherLabel")}</span>
              <input
                type="number"
                inputMode="numeric"
                min={ROUND_MINUTES.min}
                max={ROUND_MINUTES.max}
                step={1}
                value={otherText}
                onChange={(e) => setOtherText(e.target.value)}
                aria-invalid={!otherValid}
                data-testid="americano-round-minutes-input"
                className="input min-h-11 w-24"
              />
            </label>
          )}
          <p className={`mt-1 text-xs ${minutesValid ? "text-slate-500" : "text-red-600"}`} data-testid="americano-round-minutes-hint">
            {msg("americano.settings.roundMinutes.hint", { min: ROUND_MINUTES.min, max: ROUND_MINUTES.max })}
          </p>
        </fieldset>
      )}
      {plan !== null && (
        <div className="mt-3 grid min-w-0 gap-x-8 gap-y-3 md:grid-cols-2">
          <div className="min-w-0" data-testid="americano-courts" data-courts={courts} data-max={courtsMax}>
            <p className="mb-1 text-xs font-medium text-slate-600" id={`americano-courts-label-${stageId}`}>
              {msg("americano.settings.courts", { venues: venue.pluralCap })}
            </p>
            <div className="flex items-center gap-2" role="group" aria-labelledby={`americano-courts-label-${stageId}`}>
              <button
                type="button"
                className="btn btn-ghost min-h-11 min-w-11 px-3"
                aria-label={msg("americano.settings.courts.fewer", { venues: venue.plural })}
                data-testid="americano-courts-minus"
                disabled={!roundsEditable || courts <= 1}
                onClick={() => setPickedCourts(Math.max(1, courts - 1))}
              >
                −
              </button>
              <output className="min-w-[5rem] text-center text-sm font-semibold text-slate-900" aria-live="polite" data-testid="americano-courts-value">
                {msgPlural("americano.settings.courts.count", courts, { n: courts, venue: venue.singular, venues: venue.plural })}
              </output>
              <button
                type="button"
                className="btn btn-ghost min-h-11 min-w-11 px-3"
                aria-label={msg("americano.settings.courts.more", { venues: venue.plural })}
                data-testid="americano-courts-plus"
                disabled={!roundsEditable || courts >= courtsMax}
                onClick={() => setPickedCourts(Math.min(courtsMax, courts + 1))}
              >
                +
              </button>
            </div>
            <p className="mt-1 max-w-prose text-xs text-slate-600" data-testid="americano-courts-hint">
              {msg("americano.settings.courts.hint", { venue: venue.singular, players: plan.players, max: courtsMax })}
            </p>
            {plan.drawn && editable && (
              <p className="mt-1 text-xs text-slate-500" data-testid="americano-courts-drawn">
                {msg("americano.settings.courts.drawn", { venues: venue.plural })}
              </p>
            )}
          </div>
          {roundsShown && (
            <div className="min-w-0" data-testid="americano-rounds" data-rounds={rounds}>
              <p className="mb-1 text-xs font-medium text-slate-600" id={`americano-rounds-label-${stageId}`}>
                {msg("americano.settings.rounds")}
              </p>
              <div className="flex items-center gap-2" role="group" aria-labelledby={`americano-rounds-label-${stageId}`}>
                <button
                  type="button"
                  className="btn btn-ghost min-h-11 min-w-11 px-3"
                  aria-label={msg("americano.settings.rounds.fewer")}
                  data-testid="americano-rounds-minus"
                  disabled={!roundsEditable || rounds <= 1}
                  onClick={() => setRounds((r) => Math.max(1, Math.min(AMERICANO_ROUNDS.max, r - 1)))}
                >
                  −
                </button>
                <output className="min-w-[5rem] text-center text-sm font-semibold text-slate-900" aria-live="polite" data-testid="americano-rounds-value">
                  {msgPlural("americano.settings.rounds.count", rounds, { n: rounds })}
                </output>
                <button
                  type="button"
                  className="btn btn-ghost min-h-11 min-w-11 px-3"
                  aria-label={msg("americano.settings.rounds.more")}
                  data-testid="americano-rounds-plus"
                  disabled={!roundsEditable || rounds >= AMERICANO_ROUNDS.max}
                  onClick={() => setRounds((r) => Math.min(AMERICANO_ROUNDS.max, r + 1))}
                >
                  +
                </button>
              </div>
              {hint !== null && (
                <p className="mt-1 max-w-prose text-xs text-slate-600" data-testid="americano-rounds-hint" data-hint={hint}>
                  {msgPlural(`americano.settings.rounds.hint.${hint}`, rounds, { n: rounds })}{" "}
                  {hint === "full" && msg("americano.settings.rounds.hint.fullOthers")}
                  {hint !== "full" && shape !== null && shape.fullLength !== null && (
                    <span data-testid="americano-rounds-full-at" data-full={shape.fullLength}>
                      {msgPlural("americano.settings.rounds.hint.fullAt", shape.fullLength, { n: shape.fullLength })}
                    </span>
                  )}
                </p>
          )}
          {plan.drawn && editable && (
            <p className="mt-1 text-xs text-slate-500" data-testid="americano-rounds-drawn">
              {msg("americano.settings.rounds.drawn")}
            </p>
          )}
        </div>
          )}
        </div>
      )}
      {locked && (
        <p data-testid="americano-settings-locked" className="mt-2 text-xs text-slate-500">
          {msg("americano.settings.locked")}
        </p>
      )}
      {editable && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-primary min-h-11 px-3 py-1 text-xs"
            disabled={busy || !dirty || !minutesValid}
            onClick={() => void save()}
            data-testid="americano-settings-save"
          >
            {busy ? msg("americano.saving") : msg("americano.settings.save")}
          </button>
          {result !== null && (
            <span role={result.ok ? "status" : "alert"} data-testid="americano-settings-result" className={`text-xs ${result.ok ? "text-emerald-700" : "text-red-600"}`}>
              {result.text}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The court row's no-show control (RB7-O13, O1; owner pick 4 "A"): a checklist of the court's four players - tick who is absent - then
 * Record. The match is forfeited as a walkover by the pair holding them and the players who did turn up are credited. A refusal is said
 * off its code in the reader's language (RB7-R4: NO_SHOW_ALREADY_SETTLED, NO_SHOW_WITHDRAWAL_RUNNING, ...).
 */
export function NoShowControl({ match, onRecorded }: { match: Match; onRecorded: () => Promise<void> }) {
  const msg = useMsg();
  const [open, setOpen] = useState(false);
  const [absent, setAbsent] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const players = [...(match.team1.players ?? []), ...(match.team2.players ?? [])];
  if (players.length === 0) return null;

  async function record() {
    if (absent.size === 0) {
      setError(msg("americano.noShow.pickOne"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiV1(`/api/v1/fixtures/${match.fixture_id}/no-show`, { method: "POST", json: { absent: [...absent] } });
      setOpen(false);
      setAbsent(new Set());
      await onRecorded();
    } catch (err) {
      setError(americanoErrorMessage(err, msg, "americano.noShow.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 min-w-0">
      <button
        type="button"
        className="btn btn-ghost min-h-11 px-3 py-1 text-xs"
        aria-expanded={open}
        aria-controls={`americano-no-show-panel-${match.fixture_id}`}
        data-testid={`americano-no-show-${match.fixture_id}`}
        onClick={() => setOpen((v) => !v)}
      >
        {msg("americano.noShow.button")}
      </button>
      {open && (
        <fieldset id={`americano-no-show-panel-${match.fixture_id}`} className="mt-2 min-w-0 rounded-md border border-slate-200 bg-slate-50 p-3" data-testid={`americano-no-show-panel-${match.fixture_id}`}>
          <legend className="px-1 text-xs font-semibold text-slate-700">{msg("americano.noShow.title")}</legend>
          <p className="mb-1 text-xs text-slate-500">{msg("americano.noShow.hint")}</p>
          {players.map((p) => (
            <label key={p.person_id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                className="h-4 w-4 accent-purple-600"
                checked={absent.has(p.person_id)}
                onChange={(e) =>
                  setAbsent((cur) => {
                    const next = new Set(cur);
                    if (e.target.checked) next.add(p.person_id);
                    else next.delete(p.person_id);
                    return next;
                  })
                }
                data-testid={`americano-no-show-player-${p.person_id}`}
              />
              <span className="min-w-0 truncate">{p.name}</span>
            </label>
          ))}
          {error !== null && (
            <p role="alert" data-testid={`americano-no-show-error-${match.fixture_id}`} className="mt-1 text-xs text-red-600">
              {error}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-3 py-1 text-xs" disabled={busy} onClick={() => void record()} data-testid={`americano-no-show-record-${match.fixture_id}`}>
              {msg("americano.noShow.record")}
            </button>
            <button type="button" className="btn btn-ghost min-h-11 px-3 py-1 text-xs" disabled={busy} onClick={() => setOpen(false)}>
              {msg("americano.noShow.cancel")}
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
