// Why an auto-schedule run could not place anything, and what to press (BUG 8, P0 walkthrough). Client-safe: the board
// renders it beside the Auto-schedule button. The server's refusals are read by their `extra` fields, never by their
// English sentence.
import type { MessageKey } from "@/lib/messages";
import type { VenueWords } from "@/lib/venue";

/** The one code every court refusal shares (`court-candidates.ts` throws it). */
export const NO_MATCHING_COURT_CODE = "NO_MATCHING_COURT";

export type AutoIssue =
  | { kind: "noCourts" }
  | { kind: "courtTags"; tags: string[] }
  | { kind: "roundCourtTags" }
  | { kind: "courtsClosed" }
  /** The run answered, with nothing to apply; `text` already says why. */
  | { kind: "empty"; text: string };

/** Reads a `NO_MATCHING_COURT` refusal. The per-fixture guard names a `fixtureId`, the tag guard a non-empty
 *  `requiredTags`, the opening-hours guard a `from`/`to` range; a refusal with none of them is "no court at all"
 *  (none exists, or every one is archived). */
export function courtRefusalIssue(extra: Record<string, unknown>): AutoIssue {
  const tags = Array.isArray(extra.requiredTags) ? extra.requiredTags.filter((t): t is string => typeof t === "string") : [];
  if (typeof extra.fixtureId === "string") return { kind: "roundCourtTags" };
  if (tags.length > 0) return { kind: "courtTags", tags };
  if (typeof extra.from === "string" && typeof extra.to === "string") return { kind: "courtsClosed" };
  return { kind: "noCourts" };
}

export interface SaidAutoIssue {
  text: string;
  /** "add": there is nothing to use; "manage": the courts exist and need a change. */
  courtsLink: "add" | "manage" | null;
  linkLabel: string | null;
}

export function autoIssueText(
  issue: AutoIssue,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  words: VenueWords,
): SaidAutoIssue {
  if (issue.kind === "empty") return { text: issue.text, courtsLink: null, linkLabel: null };
  const courts = words.plural;
  const link = issue.kind === "noCourts" ? "add" : "manage";
  const linkLabel = msg(link === "add" ? "board.autoIssue.addCourts" : "board.autoIssue.manageCourts", { courts });
  const text =
    issue.kind === "courtTags"
      ? msg("board.autoIssue.courtTags", { courts, tags: issue.tags.join(", ") })
      : issue.kind === "roundCourtTags"
        ? msg("board.autoIssue.roundCourtTags", { courts })
        : issue.kind === "courtsClosed"
          ? msg("board.autoIssue.courtsClosed", { courts })
          : msg("board.autoIssue.noCourts", { courts });
  return { text, courtsLink: link, linkLabel };
}
