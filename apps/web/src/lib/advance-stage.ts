// The one-press "Start the knockout" / "Start the Super groups" flow on a division's Fixtures tab (P1 group 3, walkthrough #1
// and #2): whether a source stage's card offers it, and what one press does. Pure and client-safe; the panel owns the requests
// (literal URLs) and says the outcome.
import type { ProgressionSpec } from "@seazn/engine/competition";
import { addStageCanRestore } from "./add-stage-kinds";
import { resolveSeedingSourceStage } from "./seeding-source-ready";

/** The stage kinds a press can start the next stage from: a table of results, never a bracket (which advances by itself). */
export const ADVANCE_SOURCE_KINDS: ReadonlySet<string> = new Set(["group", "league", "swiss"]);

export const KNOCKOUT_TARGET_KINDS: ReadonlySet<string> = new Set(["knockout", "double_elim", "stepladder", "page_playoff"]);

export interface AdvanceStage {
  id: string;
  seq: number;
  kind: string;
  name: string;
  status: string;
  progression: Record<string, unknown> | null;
}

export type AdvanceOffer = {
  nextStageId: string;
  nextStageName: string;
  target: "knockout" | "group";
  /** Can the next stage, and any after it, be deleted and added again? Decides what a refused press may tell the organiser to do. */
  restorable: boolean;
  /** Source matches still to finish (in play or unplayed; byes are not matches). */
  unfinished: number;
  /** Name of another source of the next stage that is still open. */
  waitingOn: string | null;
  /** "finish": the source stage is not complete. "open": complete, and the draw is not confirmed. */
  state: "finish" | "open";
};

/** Each stage's live proposal status, from the stages and the proposals the division page loads side by side (same order). */
export function proposalStatusByStage(
  stages: readonly { id: string }[],
  proposals: readonly ({ status: "draft" | "stale" | "confirmed" } | null)[],
): Record<string, "draft" | "stale" | "confirmed"> {
  return Object.fromEntries(
    stages.flatMap((s, i) => {
      const proposal = proposals[i];
      return proposal ? [[s.id, proposal.status] as const] : [];
    }),
  );
}

/** The stage a source feeds by order: the one with the smallest `seq` above it. */
export function nextStageBySeq<S extends { seq: number }>(stages: readonly S[], stage: { seq: number }): S | undefined {
  return stages.filter((s) => s.seq > stage.seq).sort((a, b) => a.seq - b.seq)[0];
}

export function advanceOffer(i: {
  stage: AdvanceStage;
  stages: readonly AdvanceStage[];
  /** Every row the source stage holds. None: there is nothing to finish, so nothing to start from. */
  fixtureCount: number;
  unfinished: number;
  /** The next stage's proposal (`nextStageBySeq`). */
  proposalStatus: "draft" | "stale" | "confirmed" | undefined;
}): AdvanceOffer | null {
  if (!ADVANCE_SOURCE_KINDS.has(i.stage.kind) || i.fixtureCount === 0 || i.proposalStatus === "confirmed") return null;
  const next = nextStageBySeq(i.stages, i.stage);
  // `timing` is the app's own field on the stored spec; the engine's type knows nothing of it.
  const spec = next?.progression as (ProgressionSpec & { timing?: "setup" | "on_complete" }) | null | undefined;
  if (next === undefined || spec?.timing !== "setup") return null;
  const target = KNOCKOUT_TARGET_KINDS.has(next.kind) ? "knockout" : next.kind === "group" && i.stage.kind === "group" ? "group" : null;
  if (target === null) return null;
  // One division's stages: `resolveSeedingSourceStage` mirrors the server's own source resolution, which scopes by division.
  const rows = i.stages.map((s) => ({ ...s, division_id: "" }));
  const sources = spec.sources.map((src) => resolveSeedingSourceStage(rows, { division_id: "", seq: next.seq }, src.stage));
  if (!sources.some((s) => s?.id === i.stage.id)) return null;
  const open = sources.find((s) => s !== undefined && s.id !== i.stage.id && s.status !== "complete");
  return {
    nextStageId: next.id,
    nextStageName: next.name,
    target,
    restorable: addStageCanRestore(i.stages.filter((s) => s.seq >= next.seq).map((s) => s.kind)),
    unfinished: i.unfinished,
    waitingOn: open?.name ?? null,
    state: i.stage.status === "complete" ? "open" : "finish",
  };
}

/** The two requests one press may make. The panel supplies them, with their literal URLs. */
export interface AdvanceRequests {
  /** `already_complete`: another press or tab completed the stage first; this call did nothing more. */
  complete(): Promise<{ completed?: boolean; already_complete?: boolean; seed_proposal?: unknown }>;
  /** Must keep a live draft that names the same slate (`keep_same_slate`): this card may be older than that draft. */
  propose(): Promise<unknown>;
}

/** "drawn": the next stage's draft is there to confirm. "waiting": another source is still open. "not_ready": the server
 *  did not complete the source stage. */
export type AdvanceOutcome = "drawn" | "waiting" | "not_ready";

/** One press. A refusal is thrown to the caller, which says it (`advanceErrorText`). */
export async function runAdvance(
  offer: AdvanceOffer,
  proposalStatus: "draft" | "stale" | "confirmed" | undefined,
  requests: AdvanceRequests,
): Promise<AdvanceOutcome> {
  if (offer.state === "finish") {
    const out = await requests.complete();
    // The completion works the draft out itself when every source is complete.
    if (out.seed_proposal) return "drawn";
    // `completed: false` alone is the server refusing; with `already_complete` the stage IS complete and may still owe its draft
    // (the other press's proposal not written yet, or refused by a timetable since unfrozen).
    if (out.completed === false && out.already_complete !== true) return "not_ready";
  }
  if (offer.waitingOn !== null) return "waiting";
  // A live draft is never worked out again: the organiser may already be reading it.
  if (proposalStatus !== "draft") await requests.propose();
  return "drawn";
}
