// Start competition: the dialog's phases and the two transitions a person can race - closing it, and the start answering.
// Pure, so the rules are tested without a DOM (apps/web vitest is `environment: "node"`).
//
// While the start is in flight the dialog cannot be dismissed: ConfirmDialog disables Cancel while `busy`, but Escape and a
// backdrop press still call `onCancel`, and a dialog closed mid-start was reopened by the answer with the results. So a close
// asked for while starting is refused, and an answer only lands on the dialog that is still waiting for it.
import type { StartReason } from "@/components/v2/start-competition-reason";

export type Outcome = "ready" | "started" | "blocked" | "already_started" | "failed";

export interface DivisionOutcome {
  division_id: string;
  name: string;
  slug: string;
  outcome: Outcome;
  reason?: StartReason;
}

export interface Preview {
  /** The start would also publish the competition (a draft with a ready division). */
  publishes: boolean;
  ready: number;
  divisions: DivisionOutcome[];
}

export interface Result {
  started: number;
  competition_status: string;
  /** What the run did to a draft competition (server: competition-start.ts, decision 5). */
  publish: { outcome: "published" | "refused" | "unchanged"; reason?: StartReason };
  divisions: DivisionOutcome[];
}

export type Phase =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "loadFailed" }
  | { kind: "preview"; preview: Preview; starting: boolean; error: boolean }
  | { kind: "done"; result: Result };

const startingNow = (phase: Phase): boolean => phase.kind === "preview" && phase.starting;

/** Escape, the backdrop or Cancel: closes - except while the start is in flight, when the dialog stays as it is. */
export function closeAsked(phase: Phase): Phase {
  return startingNow(phase) ? phase : { kind: "closed" };
}

/** The start answered: the result replaces the dialog that is waiting for it, and nothing else. */
export function startAnswered(phase: Phase, result: Result): Phase {
  return startingNow(phase) ? { kind: "done", result } : phase;
}

/** The start failed to answer: the preview comes back with the error, on the dialog that is waiting for it. */
export function startFailed(phase: Phase): Phase {
  return phase.kind === "preview" && phase.starting ? { ...phase, starting: false, error: true } : phase;
}
