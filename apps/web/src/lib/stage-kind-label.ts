// W6 T14d (sign-off 8a, 10): the ONE place a stage's kind becomes words. Two screens said the raw token: the stage pill read
// `stage.kind.replace(/_/g, " ")` (so Spanish read "Double Elim" and every locale read "knockout" in English) and the division ledger's
// format line read an English table that stopped at six kinds, so a fed division card showed `double_elim + League`. Every kind of the
// wire's `StageKind` enum has a row here, and a row names a `templates.stageKind.*` dictionary key (the family the template gallery's
// structure chain already read), so a kind added to the enum without a key is a type error here and a red in the sweep test.
//
// Client-safe AND strip-types-safe: no runtime import (`import type` only).
import type { MessageKey } from "@/lib/messages";

export const STAGE_KIND_LABEL_KEY = {
  league: "templates.stageKind.league",
  group: "templates.stageKind.group",
  swiss: "templates.stageKind.swiss",
  knockout: "templates.stageKind.knockout",
  double_elim: "templates.stageKind.doubleElim",
  stepladder: "templates.stageKind.stepladder",
  page_playoff: "templates.stageKind.pagePlayoff",
  americano: "templates.stageKind.americano",
  ladder: "templates.stageKind.ladder",
} as const satisfies Record<string, MessageKey>;

export type StageKindWithLabel = keyof typeof STAGE_KIND_LABEL_KEY;

/** W7a staging check (2026-12-08): a mexicano is stored as an `americano` stage with `config.mode: "mexicano"` - one engine kind, two formats -
 *  and is said as the format the organiser chose, never "Americano". Not a wire kind: only what a label is read under. */
export const MEXICANO_LABEL_KIND = "mexicano";

/** The kind a stage is SAID as: its own, except a mexicano (above). */
export function stageLabelKind(kind: string, config: { mode?: unknown } | null | undefined): string {
  return kind === "americano" && config?.mode === "mexicano" ? MEXICANO_LABEL_KIND : kind;
}

/** The stage kind in the reader's language. A kind outside the table (a stored value no writer produces today) reads as its token with the
 *  underscores spaced: still no snake_case on a screen, and the sweep test names the kind that reached it. A mexicano reads the format's own
 *  name (`stageLabelKind`). */
export function stageKindLabel(msg: (key: MessageKey) => string, kind: string): string {
  if (kind === MEXICANO_LABEL_KIND) return msg("format.template.mexicano.label");
  return Object.hasOwn(STAGE_KIND_LABEL_KEY, kind)
    ? msg(STAGE_KIND_LABEL_KEY[kind as StageKindWithLabel])
    : kind.replace(/_/g, " ");
}

/** A division's stages as one line: "Knockout + League" (each kind in the reader's language). Null for none. */
export function stageKindsLabel(msg: (key: MessageKey) => string, kinds: readonly string[]): string | null {
  return kinds.length === 0 ? null : kinds.map((k) => stageKindLabel(msg, k)).join(" + ");
}
