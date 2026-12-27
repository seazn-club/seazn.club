"use client";

// The New challenge form (W7b T6): who challenges, then whoever is within their reach, or the one reason they can challenge nobody. Both lists, and every reason somebody in reach can not be
// challenged, are the server's answer (`rungs[].reach`), so what can be picked here is what the write accepts. The caller owns the submit button
// (`form={id}`): it sits under the form on a desktop and in the sheet's footer on a phone.
import type { LadderBlock, OrganiserLadder, OrganiserLadderRung } from "@/server/usecases/ladder";
import { challengeWhy, ownBlock, type Speech } from "./words";

/** What is picked so far, by entrant; empty until it is. */
export interface ChallengeDraft {
  challenger: string;
  opponent: string;
}

export const NO_DRAFT: ChallengeDraft = { challenger: "", opponent: "" };

/** The two rungs picked, each null until it is one the ladder still allows: the ladder can change under a half-made choice. */
export function chosen(view: OrganiserLadder, draft: ChallengeDraft): { from: OrganiserLadderRung | null; to: OrganiserLadderRung | null } {
  const from = view.rungs.find((r) => r.entrant_id === draft.challenger && r.reach.length > 0) ?? null;
  const free = from?.reach.some((r) => r.entrant_id === draft.opponent && r.blocked === null);
  return { from, to: free ? (view.rungs.find((r) => r.entrant_id === draft.opponent) ?? null) : null };
}

/** More rungs than this scroll inside the form, so the button under it stays near. */
const TALL = 8;

export function ChallengeForm({
  id,
  view,
  draft,
  error,
  speech,
  onDraft,
  onSubmit,
}: {
  id: string;
  view: OrganiserLadder;
  draft: ChallengeDraft;
  error: string | null;
  speech: Speech;
  onDraft: (draft: ChallengeDraft) => void;
  onSubmit: () => void;
}) {
  const { msg } = speech;
  const { from, to } = chosen(view, draft);
  const own = from && ownBlock(from);
  // Top rung first, as the ladder beside it reads.
  const reach = view.rungs.flatMap((r) => {
    const found = from?.reach.find((x) => x.entrant_id === r.entrant_id);
    return found ? [{ ...r, blocked: found.blocked }] : [];
  });
  const why = (blocked: LadderBlock, opponent: string) => challengeWhy(blocked, view, { challenger: from!.entrant_id, opponent }, speech);
  const ownId = `${id}-own`;

  return (
    <form
      id={id}
      data-testid="ladder-challenge-form"
      className="min-w-0 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {error !== null && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="min-w-0">
        <label htmlFor={`${id}-who`} className="label">
          {msg("ladder.form.who")}
        </label>
        <select
          id={`${id}-who`}
          data-testid="ladder-challenger"
          className="input min-h-11"
          value={from?.entrant_id ?? ""}
          aria-describedby={own === null ? undefined : ownId}
          onChange={(e) => onDraft({ challenger: e.target.value, opponent: "" })}
        >
          <option value="">{msg("ladder.form.choose")}</option>
          {view.rungs
            .filter((r) => r.reach.length > 0)
            .map((r) => (
              <option key={r.entrant_id} value={r.entrant_id}>
                {`${r.rung}. ${r.name}`}
              </option>
            ))}
        </select>
      </div>
      {own !== null && (
        <div className="min-w-0">
          <p className="label">{msg("ladder.form.whom")}</p>
          <p id={ownId} data-testid="ladder-cannot-challenge" className="text-sm text-slate-700 [overflow-wrap:anywhere]">
            {why(own, "")}
          </p>
        </div>
      )}
      {from !== null && own === null && (
        <fieldset className="min-w-0" aria-describedby={`${id}-reach`}>
          <legend className="label">{msg("ladder.form.whom")}</legend>
          <p id={`${id}-reach`} className="mb-2 text-xs text-slate-600">
            {reach.length === 1 ? msg("ladder.form.reachOne", { n: reach[0]!.rung }) : msg("ladder.form.reach", { from: reach[0]!.rung, to: reach.at(-1)!.rung })}
          </p>
          <div
            className={`space-y-2 ${reach.length > TALL ? "max-h-96 overflow-y-auto pr-1" : ""}`}
            {...(reach.length > TALL ? { role: "group", tabIndex: 0, "aria-label": msg("ladder.form.whom") } : {})}
          >
            {reach.map((r) => {
              const picked = to?.entrant_id === r.entrant_id;
              const look = r.blocked !== null ? "border-slate-200 bg-slate-50" : picked ? "border-purple-500 bg-purple-50" : "border-purple-200 bg-white hover:border-purple-400";
              return (
                <label key={r.entrant_id} data-testid="ladder-opponent" className={`flex min-h-11 min-w-0 items-start gap-3 rounded-lg border px-3 py-2.5 ${look} ${r.blocked === null ? "cursor-pointer" : ""}`}>
                  <input
                    type="radio"
                    name={`${id}-whom`}
                    value={r.entrant_id}
                    checked={picked}
                    disabled={r.blocked !== null}
                    onChange={() => onDraft({ challenger: from.entrant_id, opponent: r.entrant_id })}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-purple-600"
                  />
                  <span className="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-slate-700">{r.rung}</span>
                  <span className="min-w-0">
                    <span data-testid="ladder-opponent-name" className={`block text-sm font-medium [overflow-wrap:anywhere] ${r.blocked === null ? "text-slate-900" : "text-slate-600"}`}>
                      {r.name}
                    </span>
                    <span className="block text-xs text-slate-600">{r.blocked === null ? msg("ladder.form.free") : why(r.blocked, r.entrant_id)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      {from !== null && to !== null && (
        <p data-testid="ladder-if-they-win" className="rounded-lg bg-purple-50 px-3 py-2 text-sm text-slate-700 [overflow-wrap:anywhere]">
          {from.rung - to.rung === 1
            ? msg("ladder.form.winNext", { n: to.rung, name: to.name, down: from.rung })
            : msg("ladder.form.winFar", { n: to.rung, name: to.name })}
        </p>
      )}
    </form>
  );
}
