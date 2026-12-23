"use client";

// #404 §7 — the duplicate review queue and the merge it puts a human in front of.
//
// Seven states live here: an empty queue, the ranked list, the pairs told apart,
// the confirmation, the post-merge result, the merge log, and the reversal
// confirmation. They are one file because they share one vocabulary — "keep" and
// "merge in" mean the same thing in all of them, and a merge confirmed in one has
// to appear in the next two. Picking the other record by hand is `merge-picker.tsx`.
//
// The page (`directory/players/duplicates`) reads every list; an answer given here
// asks it to read them again.
//
// The signature of the confirmation is the consent truth row: `Shown ∧ Hidden =
// Hidden`. A merge may never widen what a person agreed to, so consent resolves
// to the STRICTER of the two (spec §4, #403), and the dialog shows that
// resolution rather than the survivor's own flags — which is the one thing here
// that can be wrong without anybody noticing.
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
// Type-only: a value import of the scheduling barrel reaches gRPC (see conflict-detail-format.ts).
import type { ConflictDetail } from "@seazn/engine/scheduling";
import { roundOrderDetailText } from "@/components/v2/board/conflict-detail-format";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import Link from "@/components/ui/console-link";
import { MergePicker, type MergePick } from "@/components/v2/merge-picker";
import { mergeHref, type ListBehind } from "@/lib/merge-address";
import type { MessageKey } from "@/lib/messages";
import { mergedDob } from "@/lib/player-profile";
import { americanoErrorText } from "@/lib/americano-error";
import { birthDate, genderWord, recordLine } from "@/lib/person-words";
import { routes } from "@/lib/routes";

// ---------------------------------------------------------------------------
// Wire shapes. These mirror `person-duplicates.ts` / `person-merge.ts` rather
// than importing them: both are `server-only`.
// ---------------------------------------------------------------------------

export interface DupPerson {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  consent: Record<string, unknown> | null;
  photo_path: string | null;
  user_id: string | null;
  /** The official they are the record behind: their own page is that one's, not a player's. */
  official_id?: string | null;
}

export type DupEvidenceKind = "name" | "dob" | "shared_entrant";
export interface DupEvidence {
  kind: DupEvidenceKind;
  /** Org DATA — a folded name, an ISO date, an entrant name. Never a sentence,
   *  so it is shown verbatim and owes no dictionary key. */
  detail: string;
}

export interface DupCandidate {
  a: DupPerson;
  b: DupPerson;
  score: number;
  evidence: DupEvidence[];
}

/** One published board the merge changed the meaning of. `name`/`status` are
 *  resolved lazily from `GET /divisions/{id}` — the merge response carries the
 *  id alone. Absent metadata never hides the row. */
export interface RevealedBoard {
  division_id: string;
  conflicts: { fixtureId: string; reason: string; detail?: string; details?: ConflictDetail }[];
  name?: string;
  status?: string;
}

/** One row of the DURABLE log. The undo window is unbounded by decision, so the
 *  history is read from the server and never held in React state: a refresh took
 *  every Undo control with it, and the decision was hollow. */
export interface MergeEntry {
  merge_id: string;
  survivor_name: string;
  absorbed_name: string;
  reversed?: boolean;
  /** The day of the merge, written for the reader. Absent on the one just made. */
  when?: string;
}

/** A pair the organiser said is two people. */
export interface ToldApart {
  a: DupPerson;
  b: DupPerson;
  /** The day they said so, written for the reader. */
  when: string;
}

interface MergeApiResult {
  merge_id: string;
  survivor: { id: string };
  revealed: { division_id: string; conflicts: RevealedBoard["conflicts"] }[];
}

// ---------------------------------------------------------------------------
// Copy tables. A dynamic `msg(\`…${kind}\`)` would not be checked against
// MessageKey, so every lookup goes through a literal map.
// ---------------------------------------------------------------------------

const EVIDENCE_KINDS: DupEvidenceKind[] = ["name", "dob", "shared_entrant"];

const EVIDENCE_LABEL: Record<DupEvidenceKind, MessageKey> = {
  name: "persons.dupes.evidence.name",
  dob: "persons.dupes.evidence.dob",
  shared_entrant: "persons.dupes.evidence.shared_entrant",
};

/** The scheduler's own vocabulary, reused rather than restated — an organiser
 *  who has seen "person overlap" on a board should read the same words here.
 *  An unmapped reason falls back to the generic label; it never renders raw. */
const CONFLICT_LABEL: Record<string, MessageKey> = {
  court: "board.conflict.conflict.court",
  rest: "board.conflict.warn.rest",
  person_overlap: "board.conflict.warn.person_overlap",
  order: "board.conflict.warn.order",
  blackout: "board.conflict.warn.blackout",
  window: "board.conflict.warn.window",
  instruction: "board.conflict.warn.instruction",
  no_slot: "board.conflict.warn.no_slot",
};

/** Consent flags this app names. Anything else an import wrote is still
 *  resolved and shown, under its raw key, after these two. */
const CONSENT_LABEL: Record<string, MessageKey> = {
  public_name: "persons.consent.name",
  public_photo: "persons.consent.photo",
};

/**
 * The client-side twin of `resolveConsent` in `person-merge.ts`: every boolean
 * flag resolves to `survivor && absorbed`, and an absent flag is a "no". Kept
 * as its own exported function so the dialog cannot quietly show one rule while
 * the server applies another.
 */
export function resolveConsentFlags(
  survivor: Record<string, unknown> | null,
  absorbed: Record<string, unknown> | null,
): Record<string, boolean> {
  const s = survivor ?? {};
  const a = absorbed ?? {};
  const out: Record<string, boolean> = {};
  for (const key of new Set([...Object.keys(s), ...Object.keys(a)])) {
    if (typeof s[key] === "boolean" || typeof a[key] === "boolean") {
      out[key] = s[key] === true && a[key] === true;
    }
  }
  return out;
}

const consentOrder = (keys: string[]): string[] => [
  ...Object.keys(CONSENT_LABEL).filter((k) => keys.includes(k)),
  ...keys.filter((k) => !(k in CONSENT_LABEL)).sort(),
];

const errorText = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

/** What a failed merge or undo tells the organiser. The server's message is
 *  English and is shown as it comes, except for a refusal this panel knows by
 *  its code, which gets its own dictionary entry: `MERGE_ROSTER_CHANGED` (the
 *  person's teams changed while the merge or the undo ran, `person-merge.ts`). */
export function mergeErrorText(
  err: unknown,
  action: "merge" | "unmerge",
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  if (err instanceof ApiV1Error && err.code === "MERGE_ROSTER_CHANGED") {
    return msg(action === "merge" ? "persons.dupes.rosterChanged.merge" : "persons.dupes.rosterChanged.unmerge");
  }
  // W7a Task 10 (RB7-R4; Task 9): two persons seated in one round of an americano or mexicano are two people - MERGE_SEATED_TOGETHER, said
  // in the reader's language with the round (lib/americano-error.ts), never the server's English.
  if (err instanceof ApiV1Error && err.code === "MERGE_SEATED_TOGETHER") return americanoErrorText(err, msg) ?? msg("persons.dupes.error");
  return errorText(err, msg("persons.dupes.error"));
}

// ---------------------------------------------------------------------------
// State 1 + 2 — the queue itself, and the shell that owns the other states.
// ---------------------------------------------------------------------------

export function DuplicatesPanel({
  orgId,
  orgSlug,
  canEdit,
  candidates,
  total,
  dismissed,
  merges,
  picking,
  behind,
}: {
  orgId: string;
  orgSlug: string;
  canEdit: boolean;
  candidates: DupCandidate[];
  /** Every pair waiting for an answer; `candidates` is the most likely of them. */
  total: number;
  dismissed: ToldApart[];
  merges: MergeEntry[];
  /** One person is picked and the other half is being looked for: the search stands in for the queue. */
  picking: MergePick | null;
  /** The list this page was opened from; its addresses carry it. */
  behind: ListBehind;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [review, setReview] = useState<DupCandidate | null>(null);
  const [outcome, setOutcome] = useState<{
    entry: MergeEntry;
    kept: DupPerson;
    boards: RevealedBoard[];
  } | null>(null);
  const [reversing, setReversing] = useState<MergeEntry | null>(null);
  const [answering, setAnswering] = useState(false);
  /** The pair just told apart, so the one press can be taken back where it was made. */
  const [answered, setAnswered] = useState<{ a: DupPerson; b: DupPerson } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<HTMLElement>(null);
  /** A merge or an undo is made. The button that opened its window goes with the row, so the queue takes the focus after the last window. */
  const toQueue = useRef(false);

  // The address holds the comparison `picking.other` opens. Closing it must not wait for the next address to arrive.
  const [closed, setClosed] = useState<string | null>(null);
  if (closed !== null && !picking?.other) setClosed(null);
  const other = picking?.other && picking.other.id !== closed ? picking.other : null;

  // After every render: from the picker the queue comes back only with the next address.
  useEffect(() => {
    if (!toQueue.current || !queue.current || review || other || outcome || reversing) return;
    toQueue.current = false;
    queue.current.focus({ preventScroll: true });
  });

  const busy = answering || refreshing;
  /** The page about this person. */
  const href = (person: DupPerson) =>
    person.official_id ? routes.directoryOfficial(orgSlug, person.official_id) : routes.directoryPlayer(orgSlug, person.id);

  /** Tell a pair apart, or take that back. The pair moves between the two lists when the page answers. */
  async function answer(pair: { a: DupPerson; b: DupPerson }, how: "POST" | "DELETE") {
    setError(null);
    setAnswering(true);
    try {
      await apiV1(`/api/v1/orgs/${orgId}/persons/distinct-pairs`, {
        method: how,
        json: { person_a: pair.a.id, person_b: pair.b.id },
      });
      setAnswered(how === "POST" ? pair : null);
      // The button that was pressed goes away with its row.
      queue.current?.focus({ preventScroll: true });
      startRefresh(() => router.refresh());
    } catch (err) {
      setError(errorText(err, msg("persons.dupes.error")));
    } finally {
      setAnswering(false);
    }
  }

  function onMerged(result: MergeApiResult, survivor: DupPerson, absorbed: DupPerson) {
    setReview(null);
    setAnswered(null);
    setOutcome({
      entry: { merge_id: result.merge_id, survivor_name: survivor.full_name, absorbed_name: absorbed.full_name },
      // Whatever the other one officiates is now under the record that was kept.
      kept: { ...survivor, official_id: survivor.official_id ?? absorbed.official_id },
      boards: result.revealed ?? [],
    });
    toQueue.current = true;
    if (picking) {
      setClosed(picking.other?.id ?? null);
      // The merge is made, so its address goes too: Back must not open it again.
      router.replace(mergeHref(orgSlug, {}, behind), { scroll: false });
    }
    router.refresh();
    // A revealed board arrives as a bare id. Name and status are fetched after
    // the fact so a slow or failed lookup can never delay — or suppress — the
    // report itself.
    void Promise.all(
      (result.revealed ?? []).map(async (board) => {
        try {
          const division = await apiV1<{ name: string; status: string }>(
            `/api/v1/divisions/${board.division_id}`,
          );
          return { ...board, name: division.name, status: division.status };
        } catch {
          return { ...board } as RevealedBoard;
        }
      }),
    ).then((boards) => setOutcome((prev) => (prev ? { ...prev, boards } : prev)));
  }

  function onReversed() {
    toQueue.current = true;
    setReversing(null);
    setOutcome(null);
    router.refresh();
  }

  return (
    <div className="space-y-8">
      {picking ? (
        <MergePicker orgSlug={orgSlug} pick={picking} behind={behind} />
      ) : (
        <section ref={queue} tabIndex={-1} aria-label={msg("persons.dupes.title")} className="space-y-3 outline-none">
          {total > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p
                data-dupes-count={String(total)}
                className="inline-flex items-baseline gap-1.5 rounded-full bg-purple-50 px-3 py-1 text-xs font-medium text-purple-700 ring-1 ring-inset ring-purple-100"
              >
                <span className="text-sm tabular-nums font-semibold">{total.toLocaleString(locale)}</span>
                {msg("persons.dupes.count")}
              </p>
              {total > candidates.length && (
                <p className="text-sm text-slate-500">
                  {msg("persons.dupes.mostLikely", { shown: candidates.length, total: total.toLocaleString(locale) })}
                </p>
              )}
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600" role="status">
              {error}
            </p>
          )}
          {answered && (
            // The pair can be a long way down from here, so its line follows the window.
            <div
              role="status"
              data-testid="not-same-done"
              className="sticky top-16 z-10 flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-emerald-50 px-3 py-1 text-sm text-emerald-800 shadow-sm ring-1 ring-emerald-200"
            >
              <span className="min-w-0 py-2 [overflow-wrap:anywhere]">
                {msg("persons.dupes.notSame.done", { a: answered.a.full_name, b: answered.b.full_name })}
              </span>
              <button
                type="button"
                data-restore={`${answered.a.id}:${answered.b.id}`}
                disabled={busy}
                onClick={() => answer(answered, "DELETE")}
                className="min-h-11 min-w-11 font-medium underline underline-offset-2 disabled:opacity-50"
              >
                {msg("persons.dupes.restore")}
              </button>
            </div>
          )}

          {candidates.length === 0 ? (
            <div
              data-dupes-empty="true"
              className="card relative overflow-hidden px-5 py-6 sm:px-6 sm:py-7"
            >
              {/* The one flourish on the good state: the console's lime floodlight
                  hairline, so "nothing to do" reads as a finished check. */}
              <span
                aria-hidden
                className="absolute inset-x-0 top-0 h-1"
                style={{ background: "linear-gradient(90deg, var(--mk-lime), transparent 80%)" }}
              />
              <div className="flex items-start gap-4">
                <span
                  aria-hidden
                  className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-base text-emerald-600 ring-1 ring-inset ring-emerald-100"
                >
                  ✓
                </span>
                <div className="min-w-0">
                  <p className="app-display text-sm font-semibold text-slate-800">
                    {msg("persons.dupes.empty.title")}
                  </p>
                  <p className="mt-1 max-w-md text-sm text-slate-500">
                    {msg("persons.dupes.empty.body")}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">{msg("persons.dupes.empty.live")}</p>
                </div>
              </div>
            </div>
          ) : (
            <ol className="space-y-3">
              {candidates.map((candidate) => (
                <li
                  key={`${candidate.a.id}:${candidate.b.id}`}
                  data-candidate={`${candidate.a.id}:${candidate.b.id}`}
                  className="card p-4 sm:p-5"
                >
                  <PairRecords pair={candidate} href={href} />

                  <div className="mt-3 border-t border-purple-50 pt-3">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-purple-700">
                      {msg("persons.dupes.strength")}
                    </p>
                    {/* Three signals, always all three: which ones did NOT fire is
                        as much of the answer as which ones did. */}
                    <ul className="flex flex-wrap gap-1.5">
                      {EVIDENCE_KINDS.map((kind) => {
                        const hit = candidate.evidence.find((e) => e.kind === kind);
                        return (
                          <li
                            key={kind}
                            data-evidence-kind={kind}
                            data-evidence-on={hit ? "true" : "false"}
                            className={`inline-flex max-w-full items-baseline gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                              hit
                                ? "border-purple-200 bg-purple-50 text-purple-800"
                                : "border-dashed border-slate-200 bg-white text-slate-500"
                            }`}
                          >
                            <span className="font-medium">{msg(EVIDENCE_LABEL[kind])}</span>
                            {hit && (
                              <span className="truncate tabular-nums text-purple-500">
                                {kind === "dob" ? birthDate(hit.detail, locale) : hit.detail}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {canEdit && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-review={`${candidate.a.id}:${candidate.b.id}`}
                        disabled={busy}
                        onClick={() => setReview(candidate)}
                        className="btn btn-primary min-h-11"
                      >
                        {msg("persons.dupes.review")}
                      </button>
                      <button
                        type="button"
                        data-not-same={`${candidate.a.id}:${candidate.b.id}`}
                        disabled={busy}
                        onClick={() => answer(candidate, "POST")}
                        className="btn btn-ghost min-h-11"
                      >
                        {msg("persons.dupes.notSame")}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {!picking && dismissed.length > 0 && (
        <section aria-labelledby="told-apart-title" data-testid="told-apart">
          <h2 id="told-apart-title" className="app-display text-lg font-semibold text-slate-800">
            {msg("persons.dupes.notSame")}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">{msg("persons.dupes.notSame.body")}</p>
          <ul className="card mt-3 divide-y divide-purple-50 px-4 py-1 sm:px-5">
            {dismissed.map((pair) => (
              <li key={`${pair.a.id}:${pair.b.id}`} data-told-apart={`${pair.a.id}:${pair.b.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <PairRecords pair={pair} href={href} />
                <div className="flex items-center gap-3">
                  <span className="text-xs tabular-nums text-slate-500">{pair.when}</span>
                  {canEdit && (
                    <button
                      type="button"
                      data-restore={`${pair.a.id}:${pair.b.id}`}
                      disabled={busy}
                      onClick={() => answer(pair, "DELETE")}
                      className="btn btn-ghost min-h-11"
                    >
                      {msg("persons.dupes.restore")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!picking && merges.length > 0 && (
        <MergeHistoryList entries={merges} onUndo={canEdit ? (entry) => setReversing(entry) : undefined} />
      )}

      {review && (
        <MergeConfirmDialog
          a={review.a}
          b={review.b}
          onCancel={() => setReview(null)}
          onMerged={onMerged}
        />
      )}
      {picking && other && (
        <MergeConfirmDialog
          key={other.id}
          a={picking.kept}
          b={other}
          toldApart={picking.toldApart}
          onCancel={() => {
            setClosed(other.id);
            router.replace(mergeHref(orgSlug, { keep: picking.kept.id, q: picking.q }, behind), { scroll: false });
          }}
          onMerged={onMerged}
        />
      )}

      {/* One window at a time: Escape would close both. */}
      {outcome && !reversing && (
        <Modal
          size="lg"
          title={msg("persons.dupes.result.title", { name: outcome.kept.full_name })}
          closeLabel={msg("persons.page.close")}
          closeSize="lg"
          onClose={() => setOutcome(null)}
        >
          <MergeOutcomeCard
            kept={outcome.kept}
            href={href(outcome.kept)}
            boards={outcome.boards}
            onUndo={() => setReversing(outcome.entry)}
            onClose={() => setOutcome(null)}
          />
        </Modal>
      )}

      {reversing && (
        <ReverseConfirmDialog
          entry={reversing}
          onCancel={() => setReversing(null)}
          onReversed={onReversed}
        />
      )}
    </div>
  );
}

/** The pair, bracketed: two records reading as one question. Each name leads to that person's page. */
function PairRecords({ pair, href }: { pair: { a: DupPerson; b: DupPerson }; href: (person: DupPerson) => string }) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  return (
    <ul className="min-w-0 max-w-full border-l-2 border-purple-100 pl-3">
      {[pair.a, pair.b].map((person) => (
        <li key={person.id} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-3">
          <Link
            href={href(person)}
            className="inline-flex min-h-11 min-w-11 items-center rounded-md text-sm font-medium text-slate-800 [overflow-wrap:anywhere] hover:text-purple-700 hover:underline"
          >
            {person.full_name}
          </Link>
          <span className="text-xs tabular-nums text-slate-500 [overflow-wrap:anywhere]">
            {recordLine(person, locale, msg) || msg("persons.dupes.value.none")}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// State 3 — the confirmation. Also the hand-pick path: a pair found with
// `merge-picker.tsx` opens this same dialog, so it gets the same record diff,
// the same consent resolution and the same affirmation.
// ---------------------------------------------------------------------------

export function MergeConfirmDialog({
  a,
  b,
  toldApart,
  onCancel,
  onMerged,
}: {
  a: DupPerson;
  b: DupPerson;
  /** The day somebody said these are two people. The queue never holds such a pair; one found by hand can be. */
  toldApart?: string | null;
  onCancel: () => void;
  onMerged: (result: MergeApiResult, survivor: DupPerson, absorbed: DupPerson) => void;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const [keepFirst, setKeepFirst] = useState(true);
  const [affirmed, setAffirmed] = useState(false);
  const [affirmedDob, setAffirmedDob] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const survivor = keepFirst ? a : b;
  const absorbed = keepFirst ? b : a;
  // The queue never suggests this pair (§6). A hand-picked one is allowed, and
  // it buys its own affirmation with both dates on screen.
  const dob = mergedDob(survivor.dob, absorbed.dob);
  const dobDiffer = dob.differ;
  const resolved = useMemo(
    () => resolveConsentFlags(survivor.consent, absorbed.consent),
    [survivor.consent, absorbed.consent],
  );
  const ready = affirmed && (!dobDiffer || affirmedDob) && !busy;
  // The account link belongs to the human, not to whichever row the organiser
  // kept: `mergePersons` carries `user_id` onto an unlinked survivor and
  // releases it from the tombstone in the same statement. Nothing is stranded —
  // but the organiser is about to fold away the record their player signs in
  // to, and the surviving record's own name and details are what that player
  // will see afterwards, so the dialog says which record holds the link and
  // offers the swap rather than staying silent about it.
  const carriesAccount = !survivor.user_id && !!absorbed.user_id;

  const fields: { label: MessageKey; of: (p: DupPerson) => string }[] = [
    { label: "persons.dupes.field.name", of: (p) => p.full_name },
    { label: "persons.dupes.field.dob", of: (p) => birthDate(p.dob, locale) },
    { label: "persons.dupes.field.gender", of: (p) => genderWord(p.gender, msg) },
    {
      label: "persons.dupes.field.account",
      of: (p) => (p.user_id ? msg("persons.dupes.value.linked") : ""),
    },
  ];

  const pill = (on: boolean, strong = false) => (
    <span
      title={strong ? msg("persons.dupes.consent.after") : undefined}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
        on
          ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100"
          : "bg-slate-100 text-slate-500 ring-1 ring-inset ring-slate-200"
      } ${strong ? "ring-2 ring-purple-300" : ""}`}
    >
      <span aria-hidden>{on ? "✓" : "–"}</span>
      {on ? msg("persons.dupes.consent.on") : msg("persons.dupes.consent.off")}
    </span>
  );

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiV1<MergeApiResult>(`/api/v1/persons/${survivor.id}/merge`, {
        method: "POST",
        json: {
          duplicate_id: absorbed.id,
          // The organiser's yes is a wire field: the usecase cannot tell a
          // confirmed merge from an unconfirmed one, and the route 422s
          // MERGE_NOT_CONFIRMED without it.
          confirmed: true,
          ...(dobDiffer ? { allow_dob_mismatch: true } : {}),
        },
      });
      onMerged(result, survivor, absorbed);
    } catch (err) {
      setError(mergeErrorText(err, "merge", msg));
    } finally {
      setBusy(false);
    }
  }

  return (
    // A merge on its way out cannot be called back, so the dialog stays until it answers.
    <Modal
      size="lg"
      title={msg("persons.dupes.dialog.title")}
      closeLabel={msg("persons.page.close")}
      closeSize="lg"
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      {toldApart && (
        <p data-told-apart-before="1" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
          {msg("persons.dupes.toldApart", { when: toldApart })}
        </p>
      )}

      {dobDiffer && (
        <p
          data-dob-differ="true"
          className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
        >
          {msg("persons.dupes.dob.differ")}{" "}
          <span className="font-semibold tabular-nums">
            {birthDate(a.dob, locale)} · {birthDate(b.dob, locale)}
          </span>
        </p>
      )}

      {carriesAccount && (
        <p
          data-account-note="1"
          className="mt-3 flex flex-wrap items-center gap-x-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700"
        >
          {msg("persons.dupes.account.note")}
          <button
            type="button"
            data-swap-account="1"
            onClick={() => setKeepFirst((v) => !v)}
            className="min-h-11 min-w-11 font-semibold underline underline-offset-2 hover:text-slate-900"
          >
            {msg("persons.dupes.dialog.swap")}
          </button>
        </p>
      )}

      {/* The record diff. Genuinely wide, so it opts into its own scroll
          container above `sm`; below `sm` each field stacks instead. */}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          data-swap="1"
          onClick={() => setKeepFirst((v) => !v)}
          className="min-h-11 min-w-11 rounded px-1 text-xs font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900"
        >
          {msg("persons.dupes.dialog.swap")}
        </button>
      </div>
      <div className="scroll-x mt-1">
        <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-[6.5rem_minmax(0,1fr)_1.75rem_minmax(0,1fr)]">
          <p className="hidden sm:block" />
          <p className="hidden text-[11px] font-semibold uppercase tracking-[0.16em] text-purple-700 sm:block">
            {msg("persons.dupes.dialog.keepCol")}
          </p>
          <p className="hidden sm:block" />
          <p className="hidden text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400 sm:block">
            {msg("persons.dupes.dialog.absorbCol")}
          </p>

          {fields.map(({ label, of }) => {
            const gone = of(absorbed);
            // The date of birth `mergePersons` keeps can be the other record's:
            // then the kept side shows it and nothing is struck through.
            const kept = label === "persons.dupes.field.dob" ? birthDate(dob.kept, locale) : of(survivor);
            const differs = kept !== gone;
            const shown = (value: string) =>
              value || <span className="text-slate-300">{msg("persons.dupes.value.none")}</span>;
            return (
              <div key={label} className="contents">
                <p className="mt-2 text-[11px] uppercase tracking-[0.14em] text-purple-700 sm:mt-3 sm:self-center">
                  {msg(label)}
                </p>
                {/* The column headers are the only thing naming the two
                    sides, and they are off screen once the grid stacks — so
                    below `sm` every value carries its own side. */}
                <p className="flex items-baseline gap-2 text-sm tabular-nums text-slate-800 sm:mt-3 sm:self-center">
                  <span
                    data-role="keep"
                    className="w-16 shrink-0 text-[10px] uppercase tracking-[0.12em] text-purple-400 sm:hidden"
                  >
                    {msg("persons.dupes.dialog.keepShort")}
                  </span>
                  {shown(kept)}
                </p>
                <p
                  aria-hidden
                  className={`hidden text-center text-xs sm:mt-3 sm:block sm:self-center ${
                    differs ? "text-amber-500" : "text-slate-300"
                  }`}
                >
                  {differs ? "≠" : "·"}
                </p>
                <p
                  className={`flex items-baseline gap-2 text-sm tabular-nums text-slate-400 sm:mt-3 sm:self-center ${
                    differs ? "sm:line-through" : ""
                  }`}
                >
                  <span
                    data-role="absorb"
                    className="w-16 shrink-0 text-[10px] uppercase tracking-[0.12em] text-slate-300 sm:hidden"
                  >
                    {msg("persons.dupes.dialog.absorbShort")}
                  </span>
                  <span className={differs ? "line-through sm:no-underline" : ""}>
                    {shown(gone)}
                  </span>
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* The signature: consent as a truth row. Not the survivor's flags —
          the resolution, spelled out, one row per flag. */}
      <section className="mt-5 rounded-xl border border-purple-100 bg-purple-50/40 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-purple-700">
            {msg("persons.dupes.consent.title")}
          </h3>
          <p className="text-xs text-purple-500">{msg("persons.dupes.consent.rule")}</p>
        </div>
        <ul className="mt-2 space-y-2">
          {consentOrder(Object.keys(resolved)).map((key) => (
            <li
              key={key}
              data-consent-key={key}
              data-resolved={resolved[key] ? "on" : "off"}
              className="flex flex-wrap items-center gap-x-2 gap-y-1"
            >
              {/* Full width below `sm` so the equation below it never wraps
                  mid-way and strands the resolved pill on its own line. */}
              <span className="w-full text-[11px] uppercase tracking-[0.14em] text-slate-500 sm:w-16 sm:shrink-0">
                {key in CONSENT_LABEL ? msg(CONSENT_LABEL[key]!) : key}
              </span>
              {pill((survivor.consent ?? {})[key] === true)}
              <span aria-hidden className="text-sm text-purple-300">
                ∧
              </span>
              {pill((absorbed.consent ?? {})[key] === true)}
              <span aria-hidden className="text-sm text-purple-300">
                =
              </span>
              {pill(resolved[key] === true, true)}
            </li>
          ))}
        </ul>
      </section>

      <p className="mt-4 text-xs text-slate-500">{msg("persons.dupes.undoable")}</p>

      <label className="mt-3 flex min-h-11 items-start gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          data-affirm="1"
          checked={affirmed}
          onChange={(e) => setAffirmed(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-purple-200 accent-purple-600"
        />
        {msg("persons.dupes.affirm")}
      </label>
      {dobDiffer && (
        <label className="mt-2 flex min-h-11 items-start gap-2 text-sm text-amber-800">
          <input
            type="checkbox"
            data-affirm-dob="1"
            checked={affirmedDob}
            onChange={(e) => setAffirmedDob(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-300 accent-amber-600"
          />
          {msg("persons.dupes.affirmDob")}
        </label>
      )}

      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600" role="status">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onCancel} disabled={busy} className="btn btn-ghost min-h-11">
          {msg("persons.dupes.cancel")}
        </button>
        <button
          type="button"
          data-merge-confirm="1"
          disabled={!ready}
          onClick={submit}
          className="btn btn-primary min-h-11"
        >
          {busy ? msg("persons.dupes.merging") : msg("persons.dupes.confirm")}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// State 4 — what the merge revealed.
// ---------------------------------------------------------------------------

/** What the result window holds: its title has already named who was kept. */
export function MergeOutcomeCard({
  kept,
  href,
  boards,
  onUndo,
  onClose,
}: {
  kept: DupPerson;
  /** The page of whoever was kept. */
  href: string;
  boards: RevealedBoard[];
  onUndo: () => void;
  onClose: () => void;
}) {
  const msg = useMsg();
  return (
    <div>
      <p>{msg("persons.dupes.result.body", { name: kept.full_name })}</p>
      <Link href={href} className="inline-flex min-h-11 items-center font-medium text-purple-700 underline underline-offset-2 [overflow-wrap:anywhere] hover:text-purple-900">
        {msg("persons.dupes.result.open", { name: kept.full_name })}
      </Link>

      {boards.length > 0 && (
        <section className="mt-4 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-3 sm:px-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-800">
            {msg("persons.dupes.revealed.title")}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-amber-800/80">
            {msg("persons.dupes.revealed.body")}
          </p>
          <ul className="mt-2.5 space-y-2">
            {boards.map((board) => {
              // A finished competition is shown quietly, never hidden: an
              // overlap on a completed board is a data-quality signal, not a
              // scheduling job.
              const completed = board.status === "completed";
              // One chip per thing said. A round-order conflict travels under the feeder's reason or
              // the generic no-slot one, so it takes its wording from its details.
              const chips = new Map(
                board.conflicts.map((c) => {
                  const text =
                    roundOrderDetailText(c.details, { msg, entrantNames: {}, fixtureTitles: {} })?.label ??
                    msg(CONFLICT_LABEL[c.reason] ?? "persons.dupes.conflict.other");
                  return [`${c.reason}|${text}`, { reason: c.reason, text }] as const;
                }),
              );
              return (
                <li
                  key={board.division_id}
                  data-board={board.division_id}
                  data-board-completed={completed ? "true" : "false"}
                  className={`rounded-lg border bg-white px-3 py-2 ${
                    completed ? "border-slate-200 opacity-70" : "border-amber-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 truncate text-sm font-medium text-slate-800">
                      {board.name ?? `${msg("persons.dupes.revealed.board")} ${board.division_id}`}
                    </span>
                    {completed && (
                      <span className="badge bg-slate-100 normal-case text-slate-500">
                        {msg("persons.dupes.revealed.completed")}
                      </span>
                    )}
                    <span className="ml-auto text-xs tabular-nums text-slate-400">
                      {board.conflicts.length}
                    </span>
                  </div>
                  <ul className="mt-1 flex flex-wrap gap-1.5">
                    {[...chips].map(([key, chip]) => (
                      <li
                        key={key}
                        data-conflict-reason={chip.reason}
                        className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                      >
                        {chip.text}
                      </li>
                    ))}
                  </ul>
                  {completed && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {msg("persons.dupes.revealed.completedNote")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" data-outcome-undo="1" onClick={onUndo} className="btn btn-danger min-h-11">
          {msg("persons.dupes.undo")}
        </button>
        <button type="button" onClick={onClose} className="btn btn-primary min-h-11">
          {msg("persons.dupes.result.done")}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// State 5 — the merge log. A reversed merge stays in it: the log is
// the audit trail, and an entry that vanished on undo would read as "that
// never happened".
// ---------------------------------------------------------------------------

export function MergeHistoryList({
  entries,
  onUndo,
}: {
  entries: MergeEntry[];
  /** Absent for a viewer, who reads the log and undoes nothing. */
  onUndo?: (entry: MergeEntry) => void;
}) {
  const msg = useMsg();
  return (
    <section aria-labelledby="merges-title">
      <h2 id="merges-title" className="app-display text-lg font-semibold text-slate-800">
        {msg("persons.dupes.history.title")}
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-slate-500">{msg("persons.dupes.history.body")}</p>
      <ul className="card mt-3 divide-y divide-purple-50 px-4 py-1 sm:px-5">
        {entries.map((entry) => (
          <li
            key={entry.merge_id}
            data-merge-entry={entry.merge_id}
            className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
          >
            <span className="min-w-0 text-sm text-slate-700 [overflow-wrap:anywhere]">
              <span className="font-medium text-slate-800">{entry.survivor_name}</span>{" "}
              <span className="text-xs text-slate-500">{msg("persons.dupes.history.pair")}</span>{" "}
              <span>{entry.absorbed_name}</span>
            </span>
            <span className="flex items-center gap-3">
              <span className="text-xs tabular-nums text-slate-500">{entry.when}</span>
              {entry.reversed ? (
                <span className="badge bg-slate-100 normal-case text-slate-500">
                  {msg("persons.dupes.history.reversed")}
                </span>
              ) : (
                onUndo && (
                  <button
                    type="button"
                    data-undo={entry.merge_id}
                    onClick={() => onUndo(entry)}
                    className="btn btn-ghost min-h-11"
                  >
                    {msg("persons.dupes.undo")}
                  </button>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// State 6 — the reversal confirmation.
// ---------------------------------------------------------------------------

export function ReverseConfirmDialog({
  entry,
  onCancel,
  onReversed,
}: {
  entry: MergeEntry;
  onCancel: () => void;
  onReversed: () => void;
}) {
  const msg = useMsg();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await apiV1(`/api/v1/persons/merges/${entry.merge_id}/reverse`, {
        method: "POST",
        json: { confirmed: true },
      });
      onReversed();
    } catch (err) {
      setError(mergeErrorText(err, "unmerge", msg));
    } finally {
      setBusy(false);
    }
  }

  return (
    // Like the merge, an undo on its way out cannot be called back.
    <Modal
      title={msg("persons.dupes.reverse.title")}
      closeLabel={msg("persons.page.close")}
      closeSize="lg"
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <p className="leading-relaxed [overflow-wrap:anywhere]">
        {msg("persons.dupes.reverse.body", {
          absorbed: entry.absorbed_name,
          survivor: entry.survivor_name,
        })}
      </p>
      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600" role="status">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onCancel} disabled={busy} className="btn btn-ghost min-h-11">
          {msg("persons.dupes.cancel")}
        </button>
        <button
          type="button"
          data-reverse-confirm="1"
          disabled={busy}
          onClick={submit}
          className="btn btn-danger min-h-11"
        >
          {busy ? msg("persons.dupes.reverse.working") : msg("persons.dupes.reverse.confirm")}
        </button>
      </div>
    </Modal>
  );
}
