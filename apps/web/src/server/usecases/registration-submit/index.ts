import "server-only";
// RS002 W4 — the entire server-side submit path: submitRegistrationGroup (the
// cart) and joinTeamEntry (the join-a-team link). Design of record:
// docs/superpowers/specs/2026-08-16-registration-redesign-design.md §3 (data
// model), §4 (submit semantics), §6 (materialization, unchanged, reused
// verbatim via `materialise`).
//
// Module topology (RS002 `_INDEX.md`, kept on purpose): `registration-
// eligibility.ts` imports nothing from `registrations/`. This file imports
// from BOTH. Never add an edge back from `registrations/` to this file —
// that is the cycle the split exists to avoid.
//
// `submitRegistration` (single-entry, pre-redesign) was deleted by RS001. Its
// capacity row-lock, ref-code retry-on-collision and #402 link policy are
// reused/ported here VERBATIM where the design is unchanged; every place this
// file's behaviour differs from it is commented at the point of difference.
//
// Folder map (MODULARIZATION.md: a verbatim split of the former `registration-submit.ts`; importers keep
// `@/server/usecases/registration-submit`):
//   types.ts          every input/output shape of the submit and join doors (the interfaces below)
//   helpers.ts        what two or more doors read: the settings and division-context loaders, the eligibility refusal, the roster cap
//   submit-group.ts   submitRegistrationGroup: the public cart, with the submit-only helpers it alone uses
//   join-preview.ts   previewJoinEntry: the join page's first read
//   join-entry.ts     joinTeamEntry: a player joining a team or pair entry through its link
export type {
  SubmitGroupContact,
  SubmitGroupPlayerInput,
  SubmitGroupEntryInput,
  SubmitGroupInput,
  SubmitGroupCtx,
  SubmitGroupEntryResult,
  SubmitGroupResult,
  JoinTeamEntryCtx,
  JoinTeamEntryInput,
  JoinTeamEntryResult,
  JoinPreviewSlot,
  JoinPreviewResult,
} from "./types";
export { submitRegistrationGroup } from "./submit-group";
export { previewJoinEntry } from "./join-preview";
export { joinTeamEntry } from "./join-entry";
