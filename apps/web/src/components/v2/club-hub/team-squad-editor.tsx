"use client";

// A team's squad, on the team's page and nowhere else: who is in it, their numbers and the captain. A saved squad fills an entrant's roster
// whenever the team is entered. People are found by the server's search, so nobody is out of reach however many there are, and someone who
// is new can be added on the spot, without a visit to Players first.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { routes } from "@/lib/routes";
import { useClubWrite } from "./use-club-write";
// RS011 review fix 1: `setTeamSquad` (server/usecases/teams.ts) computes
// `eligibility_warnings` — one entry per enrolled division whose roster
// (after this save) fails an eligibility rule, via the SAME `rosterIssues`
// evaluator every other organiser-side gate uses — but this was the only UI
// caller of `PUT /teams/{id}/squad`, and it typed the response `{members}`
// only, silently discarding the field. `EligibilityIssue` is client-safe
// (`@/lib/registration-rules`, no `server-only`), same import
// `entrants-panel.tsx`'s MISSING_DOB/MISSING_GENDER chips use.
import type { EligibilityIssue } from "@/lib/registration-rules";
import { eligibilityIssueText } from "@/lib/eligibility-issue-i18n";

export interface SquadMember {
  person_id: string;
  full_name: string;
  squad_number: number | null;
  default_position_key: string | null;
  is_captain: boolean;
  roles: string[];
}

/** Mirrors `TeamSquadEligibilityWarning` (server/usecases/teams.ts) — a
 *  squad-agnostic advisory read, never a block (a squad has no division of
 *  its own; only the divisions its entrants happen to be enrolled in
 *  today). Redeclared here rather than imported: that module is
 *  `import "server-only"`, and a client component importing anything under
 *  `@/server/**` is a `next build` failure `tsc` never catches (repo
 *  standing trap). */
export interface SquadEligibilityWarning {
  division_id: string;
  issues: EligibilityIssue[];
}

/** A person as `GET /orgs/{id}/persons/search` names them. */
interface PersonHit {
  id: string;
  full_name: string;
  external_ref: string | null;
}

/** How long the typing pauses before the server is asked. */
const SEARCH_PAUSE_MS = 250;
/** How many people the server names at most (`searchPersons`), and how many of them are offered. */
const HITS_MAX = 20;
const OFFERED = 8;

/** The person search, a text at a time. `hits`: null until the server has answered for the text in the box; `failed`: it could not. */
function usePersonSearch(orgId: string) {
  // A new object for every keystroke and every retry: an answer belongs to the one it was asked for, never to an equal text from before.
  const [asked, setAsked] = useState({ text: "" });
  const [answer, setAnswer] = useState<{ to: object; hits: PersonHit[] | null } | null>(null);
  useEffect(() => {
    const q = asked.text.trim();
    if (!q) return;
    const stop = new AbortController();
    const answered = (hits: PersonHit[] | null) => {
      if (!stop.signal.aborted) setAnswer({ to: asked, hits });
    };
    const timer = setTimeout(() => {
      apiV1<PersonHit[]>(`/api/v1/orgs/${orgId}/persons/search?q=${encodeURIComponent(q)}`, { signal: stop.signal }).then(answered, () => answered(null));
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [orgId, asked]);
  const current = answer?.to === asked ? answer : null;
  return {
    text: asked.text,
    hits: current?.hits ?? null,
    failed: current !== null && current.hits === null,
    search: (text: string) => setAsked({ text }),
    /** Empties the box, unless something else was typed in it since. */
    done: (text: string) => setAsked((now) => (now.text.trim() === text ? { text: "" } : now)),
  };
}

// The persistent squad editor: add/remove people, squad number, captain. Saved
// members auto-seed an entrant roster whenever the team is enrolled.
export function TeamSquadEditor({
  teamId,
  orgId,
  initial,
  viewerPlan,
}: {
  teamId: string;
  /** The team's organisation: the one whose people are searched. */
  orgId: string;
  initial: SquadMember[];
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  const router = useRouter();
  const { busy, error, paywall, run } = useClubWrite();
  const { text, hits, failed, search, done } = usePersonSearch(orgId);
  const [members, setMembers] = useState<SquadMember[]>(initial);
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  // RS011 review fix 1: populated from the PUT response's own
  // `eligibility_warnings` — empty until the first save (a GET carries no
  // warnings; `setTeamSquad` only computes them on a write).
  const [eligibilityWarnings, setEligibilityWarnings] = useState<SquadEligibilityWarning[]>([]);

  const memberIds = new Set(members.map((m) => m.person_id));
  const candidates = (hits ?? []).filter((p) => !memberIds.has(p.id));
  /** The server named as many as it does, so there may be others. */
  const moreMatch = hits !== null && hits.length >= HITS_MAX;
  const newName = text.trim();

  function change(next: (prev: SquadMember[]) => SquadMember[]) {
    setMembers(next);
    setDirty(true);
  }
  const addMember = (p: { id: string; full_name: string }) =>
    change((prev) => [
      ...prev,
      { person_id: p.id, full_name: p.full_name, squad_number: null, default_position_key: null, is_captain: false, roles: [] },
    ]);

  async function addNewPerson() {
    setAdding(true);
    await run(async () => {
      const person = await apiV1<{ id: string; full_name: string }>("/api/v1/persons", { method: "POST", json: { full_name: newName } });
      addMember(person);
      done(newName);
    });
    setAdding(false);
  }

  async function save() {
    const saved = await run(async () => {
      const res = await apiV1<{ members: SquadMember[]; eligibility_warnings: SquadEligibilityWarning[] }>(`/api/v1/teams/${teamId}/squad`, {
        method: "PUT",
        json: {
          members: members.map((m) => ({
            person_id: m.person_id,
            squad_number: m.squad_number,
            default_position_key: m.default_position_key,
            is_captain: m.is_captain,
            roles: m.roles,
          })),
        },
      });
      setMembers(res.members);
      setEligibilityWarnings(res.eligibility_warnings ?? []);
      setDirty(false);
    });
    // The page says how many players there are.
    if (saved) router.refresh();
  }

  let status: string | null = null;
  if (newName !== "" && !failed) {
    if (hits === null) status = msg("clubs.squad.searching");
    else if (hits.length === 0) status = msg("clubs.squad.noMatch");
    else if (moreMatch || candidates.length > OFFERED) status = msg("clubs.squad.more");
    else if (candidates.length === 0) status = msg("clubs.squad.allIn");
  }

  // While something is being sent, only the search can be used: the answer to a save replaces the squad, and would undo a change made since.
  return (
    <div className="space-y-4 text-sm">
      {members.length === 0 ? (
        <p className="text-slate-500">{msg("clubs.squad.empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {members.map((m, i) => (
            <li key={m.person_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="min-w-0 flex-1 font-medium text-slate-800 [overflow-wrap:anywhere] max-sm:basis-full">{m.full_name}</span>
              <input
                type="number"
                min={0}
                placeholder={msg("clubs.squad.numberPlaceholder")}
                value={m.squad_number ?? ""}
                disabled={busy}
                onChange={(e) => {
                  const squad_number = e.target.value ? Number(e.target.value) : null;
                  change((prev) => prev.map((mm, j) => (j === i ? { ...mm, squad_number } : mm)));
                }}
                className="input min-h-11 w-20 px-2 py-1"
                aria-label={msg("clubs.squad.noAria", { name: m.full_name })}
              />
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-slate-600">
                <input
                  type="checkbox"
                  checked={m.is_captain}
                  disabled={busy}
                  onChange={(e) => {
                    const on = e.target.checked;
                    change((prev) => prev.map((mm, j) => ({ ...mm, is_captain: j === i && on })));
                  }}
                />
                {msg("clubs.squad.captain")}
              </label>
              <button
                type="button"
                disabled={busy}
                className="min-h-11 min-w-11 text-red-600 hover:underline disabled:opacity-50"
                onClick={() => change((prev) => prev.filter((_, j) => j !== i))}
              >
                {msg("clubs.squad.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 border-t border-slate-200 pt-4">
        <label htmlFor="squad-search" className="label">
          {msg("clubs.squad.add")}
        </label>
        <input
          id="squad-search"
          type="search"
          value={text}
          onChange={(e) => search(e.target.value)}
          placeholder={msg("clubs.squad.find")}
          autoComplete="off"
          className="input min-h-11 w-full sm:max-w-sm"
        />
        {hits !== null && (
          <div className="flex flex-wrap gap-2">
            {candidates.slice(0, OFFERED).map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => addMember(p)}
                className="min-h-11 max-w-full rounded-full border border-slate-200 px-4 py-2 text-left text-slate-700 [overflow-wrap:anywhere] hover:border-purple-300 hover:text-purple-700 disabled:opacity-50"
              >
                + {p.full_name}
                {p.external_ref && <span className="text-slate-500"> {p.external_ref}</span>}
              </button>
            ))}
            {candidates.length === 0 && !moreMatch && (
              <button
                type="button"
                disabled={busy}
                className="min-h-11 max-w-full rounded-full border border-purple-300 px-4 py-2 text-left text-purple-700 [overflow-wrap:anywhere] hover:bg-purple-50 disabled:opacity-50"
                onClick={() => void addNewPerson()}
              >
                {adding ? msg("clubs.squad.adding") : msg("clubs.squad.quickAdd", { name: newName })}
              </button>
            )}
          </div>
        )}
        <p role="status" className="text-slate-500">
          {status}
        </p>
        {failed && (
          <p role="alert" className="flex flex-wrap items-center gap-x-3 text-red-600">
            {msg("clubs.squad.searchFailed")}
            <button type="button" className="min-h-11 font-medium underline" onClick={() => search(text)}>
              {msg("routeError.retry")}
            </button>
          </p>
        )}
      </div>

      <div className="space-y-3 border-t border-slate-200 pt-4">
        {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-600">
            {error}
          </p>
        )}
        {eligibilityWarnings.length > 0 && (
          <div
            data-testid="squad-eligibility-warnings"
            className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800"
          >
            <p className="font-medium">{msg("clubs.squad.eligibilityWarning.label")}</p>
            <ul className="space-y-0.5">
              {eligibilityWarnings.flatMap((warning, wi) =>
                warning.issues.map((issue, ii) => (
                  <li key={`${wi}-${ii}`}>
                    {(issue.playerName
                      ? `${issue.playerName}: `
                      : issue.playerIndex != null
                        ? `${msg("divset.entrants.eligibilityGate.playerFallback", { n: issue.playerIndex })}: `
                        : "") + eligibilityIssueText(issue, msg)}
                  </li>
                )),
              )}
            </ul>
          </div>
        )}
        <button type="button" className="btn btn-primary min-h-11 w-full sm:w-auto" disabled={busy || !dirty} onClick={() => void save()}>
          {busy && !adding ? msg("clubs.squad.saving") : msg("clubs.squad.save")}
        </button>
      </div>
    </div>
  );
}

/** A squad to read. */
function SquadList({ orgSlug, squad }: { orgSlug: string; squad: SquadMember[] }) {
  const msg = useMsg();
  if (squad.length === 0) return <p className="text-sm text-slate-500">{msg("clubs.squad.empty")}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {squad.map((m) => (
        <li key={m.person_id} className="flex flex-wrap items-center gap-x-4 py-1">
          <Link
            href={routes.directoryPlayer(orgSlug, m.person_id)}
            className="inline-flex min-h-11 min-w-11 items-center font-medium text-slate-800 [overflow-wrap:anywhere] hover:text-purple-700 hover:underline"
          >
            {m.full_name}
          </Link>
          {m.squad_number !== null && <span className="tabular-nums text-slate-500">{msg("persons.page.squadNo", { n: m.squad_number })}</span>}
          {m.is_captain && <span className="rounded-full bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-700">{msg("persons.page.captain")}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The squad on the team's page: an editor changes it, a viewer reads it. */
export function TeamSquadPanel({
  teamId,
  orgId,
  orgSlug,
  squad,
  canEdit,
  viewerPlan,
}: {
  teamId: string;
  orgId: string;
  orgSlug: string;
  squad: SquadMember[];
  canEdit: boolean;
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="squad-title">
      <h2 id="squad-title" className="font-semibold text-slate-900">
        {msg("clubs.squad.title")}
      </h2>
      {canEdit ? (
        <TeamSquadEditor teamId={teamId} orgId={orgId} initial={squad} viewerPlan={viewerPlan} />
      ) : (
        <SquadList orgSlug={orgSlug} squad={squad} />
      )}
    </section>
  );
}
