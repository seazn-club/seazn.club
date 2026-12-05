"use client";

// Americano / Mexicano console (Jul3/08 §3): rotation grid with inline score
// entry + a live personal-points leaderboard. Padel scoring is per-point, not
// win/loss — you enter each pair's points; the running total is who's winning
// the night. Courtside entry is the whole workflow, so scores go in-grid
// rather than through the separate fixture console.
//
// W7a app PR A Task 11 (RB7-L4a, L7, B4, B8, O1 action, R4; OWNER 330 picks 2-4): the session settings card above the round grid (pick 2),
// the standings as two-line rows at every width with the tie line under them (pick 3), and the court row's no-show checklist (pick 4).
// Every refusal is said off its code through `americanoErrorText` (RB7-R4), never the server's English. `scoreMatch` is untouched.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { americanoErrorMessage, americanoErrorText } from "@/lib/americano-error";
import { TIE_LINE_KEY, type StandingsRow } from "@/lib/americano-standings";
import type { AmericanoSettings, ByeCredit, MatchLength } from "@/lib/americano-settings";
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
  court: number;
  status: string;
  team1: Team;
  team2: Team;
}
interface Round {
  round_no: number;
  matches: Match[];
}
interface View {
  stage_id: string;
  mode: "americano" | "mexicano";
  settings: AmericanoSettings;
  rounds: Round[];
  leaderboard: StandingsRow[];
}

export function AmericanoPanel({ stageId, canEdit, revision }: { stageId: string; canEdit: boolean; /** The stage's fixtures as the page last read them (id + status): a change - Draw next round on the rail, a score elsewhere - reloads the view. */ revision?: string }) {
  const msg = useMsg();
  const router = useRouter();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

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

  // The settings lock once a fixture of round 1 has started (the server's `fixtureStartedSql` is the arbiter; a refusal is said below).
  const started = view.rounds.some((r) => r.matches.some((m) => m.status !== "scheduled"));

  return (
    <div className="mb-6 space-y-4" aria-label={msg("americano.rotationAria")}>
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold text-slate-900">{msg("americano.rotation")}</h2>
        <span className="chip capitalize">{view.mode}</span>
        <span className="text-xs text-slate-400">{msg("americano.subtitle")}</span>
      </div>

      {failureText !== null && (
        <p role="alert" data-testid="americano-error" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {failureText}
        </p>
      )}

      <SettingsCard stageId={stageId} settings={view.settings} locked={started} canEdit={canEdit} onSaved={load} />

      {view.leaderboard.length > 0 && <Standings rows={view.leaderboard} />}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3">
        {view.rounds.map((round) => (
          <section key={round.round_no} className="card min-w-0 p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-700">{msg("schedule.round", { n: round.round_no })}</h3>
            <ul className="space-y-3">
              {round.matches.map((m) => (
                <MatchRow
                  key={m.fixture_id}
                  match={m}
                  canEdit={canEdit}
                  onRecorded={changed}
                  saving={savingId === m.fixture_id}
                  onSave={async (s1, s2) => {
                    setError(null);
                    setSavingId(m.fixture_id);
                    try {
                      await scoreMatch(m.fixture_id, s1, s2);
                      await changed();
                    } catch (err) {
                      setError(failureOf(err, "americano.saveFailed"));
                    } finally {
                      setSavingId(null);
                    }
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

// Post the score: start the fixture (idempotent-ish — skip if already past
// scheduled) then the generic.result. Uses the live seq so re-runs are safe.
async function scoreMatch(fixtureId: string, s1: number, s2: number): Promise<void> {
  const state = await apiV1<{ status: string; last_seq: number | null }>(
    `/api/v1/fixtures/${fixtureId}/state`,
  );
  let seq = state.last_seq ?? 0;
  if (state.status === "scheduled") {
    await apiV1(`/api/v1/fixtures/${fixtureId}/events`, {
      method: "POST",
      json: { expected_seq: seq, type: "core.start", payload: {} },
    });
    seq += 1;
  }
  await apiV1(`/api/v1/fixtures/${fixtureId}/events`, {
    method: "POST",
    json: { expected_seq: seq, type: "generic.result", payload: { p1Score: s1, p2Score: s2 } },
  });
}

export function MatchRow({
  match,
  canEdit,
  saving,
  onSave,
  onRecorded,
}: {
  match: Match;
  canEdit: boolean;
  saving: boolean;
  onSave: (s1: number, s2: number) => void;
  onRecorded: () => Promise<void>;
}) {
  const msg = useMsg();
  const decided = match.status === "decided" || match.status === "finalized";
  const [s1, setS1] = useState(match.team1.score?.toString() ?? "");
  const [s2, setS2] = useState(match.team2.score?.toString() ?? "");

  return (
    <li className="min-w-0 rounded-md border border-slate-100 p-2">
      <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
        {msg("americano.court", { n: match.court })}
        {decided && <span className="text-emerald-600">{msg("americano.scored")}</span>}
        {match.status === "forfeited" && <span className="text-amber-700">{msg("americano.walkover")}</span>}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 break-words font-medium text-slate-800">{match.team1.label}</span>
        {canEdit && !decided ? (
          <input
            aria-label={msg("americano.scoreAria", { label: match.team1.label })}
            type="number"
            min={0}
            // `.input`'s own padding loses to `px-2 py-1 text-xs` under
            // Tailwind's utilities layer (S13/#422 W11). `min-h-11` survives it.
            className="input min-h-11 w-14 px-2 py-1 text-right text-xs"
            value={s1}
            onChange={(e) => setS1(e.target.value)}
          />
        ) : (
          <span className="w-14 text-right font-semibold text-slate-700">{match.team1.score ?? "–"}</span>
        )}
        <span className="text-slate-300">·</span>
        {canEdit && !decided ? (
          <input
            aria-label={msg("americano.scoreAria", { label: match.team2.label })}
            type="number"
            min={0}
            className="input min-h-11 w-14 px-2 py-1 text-xs"
            value={s2}
            onChange={(e) => setS2(e.target.value)}
          />
        ) : (
          <span className="w-14 font-semibold text-slate-700">{match.team2.score ?? "–"}</span>
        )}
        <span className="min-w-0 flex-1 break-words font-medium text-slate-800">{match.team2.label}</span>
      </div>
      {canEdit && !decided && (
        <div className="mt-2 text-right">
          <button
            type="button"
            className="btn btn-primary px-3 py-1 text-xs"
            disabled={saving || s1 === "" || s2 === ""}
            onClick={() => onSave(Number(s1), Number(s2))}
          >
            {saving ? msg("americano.saving") : msg("americano.saveScore")}
          </button>
        </div>
      )}
      {canEdit && NO_SHOW_STATUSES.has(match.status) && <NoShowControl match={match} onRecorded={onRecorded} />}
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
export function Standings({ rows }: { rows: readonly StandingsRow[] }) {
  const msg = useMsg();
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
              <span title={l.name} className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{l.name}</span>
              <span className="shrink-0 text-right">
                <span data-testid={`americano-total-${l.person_id}`} className="text-sm font-semibold tabular-nums text-purple-700">
                  {l.credit > 0 ? oneDecimal(l.total) : l.total}
                </span>
                {l.credit > 0 && (
                  <span
                    data-testid={`americano-credit-${l.person_id}`}
                    title={msg("americano.creditTitle", { credit: oneDecimal(l.credit) })}
                    className="ml-1.5 text-xs text-slate-500"
                  >
                    {msg("americano.credit", { credit: oneDecimal(l.credit) })}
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1">
      <dt>{label}</dt>
      <dd className="font-medium tabular-nums text-slate-700">{value}</dd>
    </div>
  );
}

/**
 * The session settings (RB7-B4; owner pick 2 "A"): a card above the round grid - the bye credit and the round format. A new stage reads its
 * defaults (own average, play the game out). Editable until round 1 starts; then read-only with the reason (class 19: pin what it opens at).
 * Timed rounds are not offered until app PR B (the server refuses them: AMERICANO_TIMED_NOT_YET), so that option shows disabled.
 */
export function SettingsCard({
  stageId,
  settings,
  locked,
  canEdit,
  onSaved,
}: {
  stageId: string;
  settings: AmericanoSettings;
  locked: boolean;
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const msg = useMsg();
  const [byeCredit, setByeCredit] = useState<ByeCredit>(settings.byeCredit);
  const [matchLength, setMatchLength] = useState<MatchLength>(settings.matchLength);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const editable = canEdit && !locked;
  const dirty = byeCredit !== settings.byeCredit || matchLength !== settings.matchLength;

  async function save() {
    setBusy(true);
    setResult(null);
    try {
      await apiV1(`/api/v1/stages/${stageId}`, { method: "PATCH", json: { byeCredit, matchLength } });
      setResult({ ok: true, text: msg("americano.settings.saved") });
      await onSaved();
    } catch (err) {
      setResult({ ok: false, text: americanoErrorMessage(err, msg, "americano.settings.failed") });
    } finally {
      setBusy(false);
    }
  }

  const option = (name: string, value: string, checked: boolean, label: string, onChange: () => void, disabled = false) => (
    <label key={value} className={`flex min-h-11 items-center gap-2 text-sm ${editable && !disabled ? "cursor-pointer text-slate-800" : "text-slate-500"}`}>
      <input
        type="radio"
        name={`${name}-${stageId}`}
        value={value}
        checked={checked}
        disabled={!editable || disabled}
        onChange={onChange}
        className="h-4 w-4 accent-purple-600"
      />
      <span className="min-w-0">{label}</span>
    </label>
  );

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
          {option("len", "timed", matchLength === "timed", msg("americano.settings.matchLength.timed"), () => setMatchLength("timed"), true)}
        </fieldset>
      </div>
      {locked && (
        <p data-testid="americano-settings-locked" className="mt-2 text-xs text-slate-500">
          {msg("americano.settings.locked")}
        </p>
      )}
      {editable && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary min-h-11 px-3 py-1 text-xs" disabled={busy || !dirty} onClick={() => void save()} data-testid="americano-settings-save">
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
