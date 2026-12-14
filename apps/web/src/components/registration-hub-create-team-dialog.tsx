"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiV1Error, apiV1 } from "@/lib/client-v1";
import { americanoErrorText } from "@/lib/americano-error";
import { PROMOTE_OVER_CAPACITY_CODE, PROMOTE_PLAN_LIMIT_CODE } from "@/lib/registration-promote";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { useLimitStep } from "@/components/competition-pass-provider";
import { limitStepKey } from "@/lib/viewer-plan";
import { Modal } from "@/components/modal";

export interface PoolCandidateItem {
  registration_id: string;
  display_name: string;
  gender: "m" | "f" | "x" | null;
  status: string;
  created_at: string;
}

export interface PoolCandidatesResponse {
  division_id: string;
  division_name: string;
  division_category: string | null;
  roster_cap: number | null;
  candidates: PoolCandidateItem[];
}

export interface CreateTeamFromPoolResponse {
  registration_id: string;
  entrant_id: string;
  display_name: string;
  assigned_count: number;
  roster_count: number;
  roster_cap: number | null;
  player_ids: string[];
}

export interface RegistrationHubCreateTeamDialogProps {
  onClose: () => void;
  divisionId: string;
  divisionName: string;
  preselectedId?: string | null;
  onCreated?: (res: CreateTeamFromPoolResponse) => void;
}

export interface RegistrationHubCreateTeamTriggerProps {
  divisionId: string;
  divisionName: string;
}

export function mixedSelectionBlocks(
  divisionCategory: string | null,
  rosterCap: number | null,
  selectedCandidates: PoolCandidateItem[],
): boolean {
  if (divisionCategory !== "mixed") return false;
  if (rosterCap === null || selectedCandidates.length < rosterCap) return false;
  const seen = new Set(
    selectedCandidates.map((c) => c.gender).filter((g): g is "m" | "f" => g === "m" || g === "f"),
  );
  return seen.size < 2;
}

/** The division's waiting players. */
function readPool(divisionId: string): Promise<PoolCandidatesResponse> {
  return apiV1<PoolCandidatesResponse>(`/api/v1/divisions/${divisionId}/registrations/pool-candidates`);
}

/** From a player's row: that player, or nobody if they have left the pool - never a stranger in their place.
 *  From the pool banner: as many as one team holds, longest-waiting first (the order the server lists them). */
function openingSelection(pool: PoolCandidatesResponse, preselectedId: string | null): Set<string> {
  const ids = pool.candidates.map((c) => c.registration_id);
  if (preselectedId) return new Set(ids.filter((id) => id === preselectedId));
  return new Set(ids.slice(0, pool.roster_cap ?? ids.length));
}

/** Groups pooled solo sign-ups into a new confirmed team. Mount it only while open, so every open starts fresh. */
export function RegistrationHubCreateTeamDialog({
  onClose,
  divisionId,
  divisionName,
  preselectedId = null,
  onCreated,
}: RegistrationHubCreateTeamDialogProps) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  // Where a plan-limit refusal points the organiser: the plan (Community), the Event Pass (Pro) or a conversation (the most we sell).
  const limitNextStep = useLimitStep();
  const router = useRouter();
  const [data, setData] = useState<PoolCandidatesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamName, setTeamName] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [needsOverCapacityConfirm, setNeedsOverCapacityConfirm] = useState(false);

  useEffect(() => {
    let cancelled = false;
    readPool(divisionId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setSelectedIds(openingSelection(res, preselectedId));
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [divisionId, preselectedId]);

  // A refusal lands under a list that may be scrolled far above it. Stable, so it scrolls once as the line appears.
  const reveal = useCallback((el: HTMLParagraphElement | null) => {
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  const loading = data === null && loadError === null;
  const candidates = data?.candidates ?? [];
  const rosterCap = data?.roster_cap ?? null;
  const selectedList = candidates.filter((c) => selectedIds.has(c.registration_id));
  const overRosterCap = rosterCap !== null && selectedList.length > rosterCap;
  const mixedBlocked = mixedSelectionBlocks(data?.division_category ?? null, rosterCap, selectedList);
  const trimmedName = teamName.trim();
  const canSubmit =
    data !== null && !submitting && trimmedName.length > 0 && selectedList.length > 0 && !overRosterCap && !mixedBlocked;

  function close() {
    if (!submitting) onClose();
  }

  function reselect(next: (prev: Set<string>) => Set<string>) {
    setSubmitError(null);
    setNeedsOverCapacityConfirm(false);
    setSelectedIds(next);
  }

  function toggle(id: string) {
    reselect((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** The room refusals are said from their codes, in the organiser's language and about a new team. */
  function refusalText(err: unknown): string {
    if (err instanceof ApiV1Error) {
      const extra = err.extra as { capacity: number; taken: number; limit: number; max: number; entrants: number };
      if (err.code === PROMOTE_OVER_CAPACITY_CODE) {
        return msgPlural("reg.hub.registrants.createTeam.overCapacity", extra.capacity, {
          capacity: extra.capacity,
          taken: extra.taken,
        });
      }
      if (err.code === PROMOTE_PLAN_LIMIT_CODE) {
        return `${msgPlural("reg.hub.registrants.createTeam.planLimit", extra.limit, { limit: extra.limit })} ${msg(limitStepKey(limitNextStep, "reg.hub.registrants.createTeam.planLimit.stepUpgrade"))}`;
      }
      if (err.code === "FORMAT_TOO_MANY_ENTRANTS") {
        return msg("reg.hub.registrants.createTeam.formatMax", { max: extra.max, entrants: extra.entrants });
      }
    }
    return americanoErrorText(err, msg) ?? (err instanceof Error ? err.message : String(err));
  }

  /** After a refusal the pool has usually moved. Re-read it and keep the organiser's own ticks, minus anyone who has gone. */
  async function refreshPool() {
    try {
      const res = await readPool(divisionId);
      setData(res);
      setSelectedIds((prev) => new Set(res.candidates.map((c) => c.registration_id).filter((id) => prev.has(id))));
    } catch {
      // The refusal already on screen is what needs reading; the list stays as it was.
    }
  }

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiV1<CreateTeamFromPoolResponse>(`/api/v1/divisions/${divisionId}/registrations/create-team`, {
        method: "POST",
        json: {
          display_name: trimmedName,
          registration_ids: selectedList.map((c) => c.registration_id),
          ...(needsOverCapacityConfirm ? { confirm_over_capacity: true } : {}),
        },
      });
      onCreated?.(res);
      onClose();
      router.refresh();
    } catch (err) {
      const overCapacity = err instanceof ApiV1Error && err.code === PROMOTE_OVER_CAPACITY_CODE;
      setNeedsOverCapacityConfirm(overCapacity);
      setSubmitError(refusalText(err));
      if (!overCapacity) void refreshPool();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={msg("reg.hub.registrants.createTeam.title")}
      closeLabel={msg("reg.hub.registrants.createTeam.close")}
      closeSize="lg"
      onClose={close}
      footer={
        <>
          <button
            type="button"
            data-registration-hub-create-team-action="cancel"
            disabled={submitting}
            onClick={close}
            className="btn btn-ghost max-md:min-h-11"
          >
            {msg("reg.hub.registrants.assign.cancel")}
          </button>
          <button
            type="button"
            data-registration-hub-create-team-action="submit"
            disabled={!canSubmit}
            onClick={() => void submit()}
            className="btn btn-primary max-md:min-h-11"
          >
            {submitting
              ? msg("reg.hub.registrants.createTeam.creating")
              : needsOverCapacityConfirm
                ? msg("reg.hub.registrants.createTeam.confirmOverCapacity")
                : msg("reg.hub.registrants.createTeam.submit")}
          </button>
        </>
      }
    >
      {/* `px-1`: the body scrolls, so it clips the focus ring of a control flush against its edge. No negative margin to
          win the space back: that widens the body past its scroller and the sheet scrolls sideways. */}
      <div data-registration-hub-create-team-dialog className="px-1">
        <p className="break-words">{data?.division_name ?? divisionName}</p>

        <label className="mt-4 block">
          <span className="label">{msg("reg.hub.registrants.createTeam.nameLabel")}</span>
          <input
            autoFocus
            type="text"
            maxLength={200}
            data-registration-hub-create-team-name
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            placeholder={msg("reg.hub.registrants.createTeam.namePlaceholder")}
            disabled={submitting}
            className="input mt-1 min-h-11 w-full"
          />
        </label>

        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="label">{msg("reg.hub.registrants.createTeam.playersLabel")}</span>
          {data && candidates.length > 0 && (
            <span className="text-xs tabular-nums text-slate-500" aria-live="polite" data-registration-hub-create-team-count>
              {rosterCap !== null
                ? msg("reg.hub.registrants.createTeam.selectedCap", { count: selectedList.length, cap: rosterCap })
                : msg("reg.hub.registrants.createTeam.selected", { count: selectedList.length })}
            </span>
          )}
        </div>

        {loading && <p className="mt-2">{msg("reg.hub.registrants.createTeam.loading")}</p>}
        {loadError && (
          <p className="mt-2 font-medium text-red-600" role="alert">
            {loadError}
          </p>
        )}
        {data && candidates.length === 0 && (
          <p className="mt-2" data-registration-hub-create-team-empty>
            {msg("reg.hub.registrants.createTeam.empty")}
          </p>
        )}

        {candidates.length > 0 && (
          <>
            <div className="flex items-center gap-4 text-xs">
              <button
                type="button"
                data-registration-hub-create-team-select-batch
                disabled={submitting}
                onClick={() =>
                  reselect(() => new Set(candidates.slice(0, rosterCap ?? candidates.length).map((c) => c.registration_id)))
                }
                className="font-medium text-purple-700 hover:underline max-md:min-h-11"
              >
                {rosterCap !== null && candidates.length > rosterCap
                  ? msg("reg.hub.registrants.createTeam.selectUpTo", { count: rosterCap })
                  : msg("reg.hub.registrants.createTeam.selectAll")}
              </button>
              <button
                type="button"
                data-registration-hub-create-team-clear
                disabled={submitting}
                onClick={() => reselect(() => new Set())}
                className="text-slate-500 hover:text-slate-700 max-md:min-h-11"
              >
                {msg("reg.hub.registrants.createTeam.clearSelection")}
              </button>
            </div>

            {(overRosterCap || mixedBlocked) && (
              <p className="mt-2 text-xs font-medium text-red-600" role="alert" data-registration-hub-create-team-error>
                {overRosterCap
                  ? msg("reg.hub.registrants.createTeam.overRosterCap", { cap: rosterCap!, count: selectedList.length })
                  : msg("reg.hub.registrants.createTeam.mixedWarning")}
              </p>
            )}

            <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {candidates.map((c) => (
                <li key={c.registration_id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-purple-50">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(c.registration_id)}
                      disabled={submitting}
                      data-registration-hub-create-team-candidate={c.registration_id}
                      onChange={() => toggle(c.registration_id)}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 text-purple-600"
                    />
                    <span className="min-w-0 flex-1 break-words font-medium text-slate-900">{c.display_name}</span>
                    {c.gender && (
                      <span className="shrink-0 text-xs text-slate-500">{msg(`register.who.gender.${c.gender}`)}</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}

        {submitError && (
          <p
            ref={reveal}
            className="mt-3 rounded-lg bg-red-50 px-3 py-2 font-medium text-red-700"
            role="alert"
            data-registration-hub-create-team-error
          >
            {submitError}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Button + owned dialog for the Registrants tab pool summary banner. */
export function RegistrationHubCreateTeamTrigger({
  divisionId,
  divisionName,
}: RegistrationHubCreateTeamTriggerProps) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="contents">
      <button
        ref={openerRef}
        type="button"
        data-registration-hub-create-team-open={divisionId}
        onClick={() => {
          setFeedback(null);
          // The Modal hands focus back to whatever holds it as it opens, and Safari does not focus a button on click.
          openerRef.current?.focus();
          setOpen(true);
        }}
        className="btn btn-primary shrink-0 text-xs max-md:min-h-11 max-sm:w-full"
      >
        {msg("reg.hub.registrants.createTeam.cta")}
      </button>
      {feedback && (
        <span className="text-xs font-medium text-green-700" role="status">
          {feedback}
        </span>
      )}
      {open && (
        <RegistrationHubCreateTeamDialog
          onClose={() => setOpen(false)}
          divisionId={divisionId}
          divisionName={divisionName}
          onCreated={(res) => {
            setFeedback(
              msgPlural("reg.hub.registrants.createTeam.created", res.assigned_count, {
                team: res.display_name,
                count: res.assigned_count,
              }),
            );
          }}
        />
      )}
    </div>
  );
}
