// What a division's header and tab strip need that is not already a field of the division (owner, 2026-12-15: the schedule is a tab,
// so the division page and the division's schedule route draw ONE header and ONE strip, `components/v2/division-chrome.tsx`).
//
// The division page loads these inside its own read (it needs several of them for other things), through the same functions; the
// schedule route calls `loadDivisionChrome` and so loads ONLY these, never the page's run sheet, rules or standings reads. Each
// fact has one function here, so the two routes cannot disagree about who sees a tab or what Start says.
import { effectiveEntrantModel, type EntrantKind } from "@seazn/engine/sport";
import { isChessSport } from "@/lib/chess-individual-only";
import { divisionScoringClosed } from "@/lib/division-phase";
import { setupSeedingStages, stagesAwaitingConfirm } from "@/lib/division-console-tabs";
import { PaymentRequiredError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { resolveModule } from "@/server/engine-db";
import { readAmericanoFieldSize } from "@/server/usecases/americano";
import { countBansToReview, getDisciplineRules } from "@/server/usecases/discipline";
import { DEPARTED_STATUSES } from "@/server/usecases/entrants";
import { getSeedProposal } from "@/server/usecases/stages";

/**
 * Is discipline offered here? `getDisciplineRules` returns null when the sport has no card model (tab hidden), throws 402 when
 * the sport HAS a model but the org isn't entitled (tab shown with the PlusReveal), or a doc when entitled. Editors only: the
 * config surface lives with the organiser.
 */
export async function readDisciplineOffer(auth: AuthCtx, divisionId: string, canEdit: boolean) {
  let rules: Awaited<ReturnType<typeof getDisciplineRules>> = null;
  let available = false;
  let gated = false;
  if (canEdit) {
    try {
      rules = await getDisciplineRules(auth, divisionId);
      available = rules !== null;
    } catch (err) {
      if (err instanceof PaymentRequiredError) {
        available = true;
        gated = true;
      } else throw err;
    }
  }
  return { rules, available, gated };
}

/** Bans awaiting the organiser's review, as the dot on the Discipline tab. ONE guard: `rules` is read for editors only, and is null
 *  whenever the sport has no discipline model or the pass-scoped gate refused it, so a viewer, an unentitled org or a tab-less
 *  sport never reaches the count. */
export async function readBansToReview(
  auth: AuthCtx,
  divisionId: string,
  rules: Awaited<ReturnType<typeof getDisciplineRules>>,
): Promise<number> {
  return rules !== null ? countBansToReview(auth, divisionId) : 0;
}

/** The seed proposal of each propose/confirm-at-setup stage, for an organiser who can act (a viewer or a frozen club has nothing
 *  to confirm, and is not even asked). `proposals` is index-aligned with `seedingStages`. */
export async function readSeedProposals<S extends { id: string; progression: unknown }>(
  auth: AuthCtx,
  stages: readonly S[],
  editable: boolean,
) {
  const seedingStages = setupSeedingStages(stages);
  const proposals =
    editable && seedingStages.length > 0 ? await Promise.all(seedingStages.map((s) => getSeedProposal(auth, s.id))) : [];
  return { seedingStages, proposals };
}

/** The division's FIELD, as Start reads it: an americano's or mexicano's is its PERSONS (an entrant row does not carry them), so
 *  its count is the server's (and read only while Start is offered); any other format's is the entrants still in. */
export async function launchFieldSize(
  auth: AuthCtx,
  division: { id: string; status: string },
  stages: readonly { kind: string; seq?: number | null }[],
  entrants: readonly { status: string }[],
): Promise<number> {
  const firstStageKind = [...stages].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))[0]?.kind;
  const americano =
    firstStageKind === "americano" && divisionScoringClosed(division.status) ? await readAmericanoFieldSize(auth, division.id) : null;
  return americano ?? entrants.filter((e) => !DEPARTED_STATUSES.has(e.status as never)).length;
}

/** Effective entrant model (sport default, then `config.entrants`). Chess is individual-only (owner ruling 2026-10-26): a division
 *  saved before the ruling may still carry a widened `config.entrants`, so the stored override is NOT read for chess. */
export function entrantModelOf(
  sportModule: { entrantModel?: Parameters<typeof effectiveEntrantModel>[0] },
  division: { sport_key: string; config: unknown },
) {
  return effectiveEntrantModel(
    sportModule.entrantModel ?? null,
    isChessSport(division.sport_key) ? null : (division.config as Parameters<typeof effectiveEntrantModel>[1]),
  );
}

/** The club's live courts (venues and courts not archived): the getting-started panel's step 5 names them when there are any. */
export function liveCourtCount(
  venues: readonly { archived_at: unknown; courts: readonly { archived_at: unknown }[] }[],
): number {
  return venues
    .filter((v) => v.archived_at === null)
    .reduce((n, v) => n + v.courts.filter((c) => c.archived_at === null).length, 0);
}

export interface DivisionChromeFacts {
  disciplineAvailable: boolean;
  bansToReview: number;
  pendingSeedProposals: number;
  /** Start's field (`launchFieldSize`). */
  activeEntrants: number;
  courts: number;
  entrantKind: EntrantKind;
}

/**
 * The schedule route's read: the header's facts from what the route already holds (the division, its stages and entrants, the
 * org's venues) and the few reads the route does not otherwise make. Cheap by design: a discipline read and a ban count for an
 * editor, a proposal per setup-timing stage (at most a handful), and an americano's field only while Start is offered.
 */
export async function loadDivisionChrome(i: {
  auth: AuthCtx;
  /** `readDisciplineOffer`'s answer, which the route reads beside its other reads. */
  discipline: Awaited<ReturnType<typeof readDisciplineOffer>>;
  editable: boolean;
  division: { id: string; status: string; sport_key: string; module_version: string; config: unknown };
  stages: readonly { id: string; kind: string; seq?: number | null; progression: unknown }[];
  entrants: readonly { status: string }[];
  venues: Parameters<typeof liveCourtCount>[0];
}): Promise<DivisionChromeFacts> {
  const { auth, division, discipline } = i;
  const [bansToReview, seed, activeEntrants] = await Promise.all([
    readBansToReview(auth, division.id, discipline.rules),
    readSeedProposals(auth, i.stages, i.editable),
    launchFieldSize(auth, division, i.stages, i.entrants),
  ]);
  return {
    disciplineAvailable: discipline.available,
    bansToReview,
    pendingSeedProposals: stagesAwaitingConfirm(seed.seedingStages, seed.proposals).length,
    activeEntrants,
    courts: liveCourtCount(i.venues),
    entrantKind: entrantModelOf(resolveModule(division.sport_key, division.module_version), division).defaultKind,
  };
}
