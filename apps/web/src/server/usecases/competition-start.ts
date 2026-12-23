import "server-only";
// Start competition (owner-approved 2026-12-22): start every READY division of a competition in one action.
//
// The organiser's problem: a competition with eight divisions is eight visits to eight division pages to press Start
// eight times on the morning of the event. The sibling of `competition-schedule-publish.ts`, and shaped by the same
// decisions:
//
//  1. BEST EFFORT, NOT ALL-OR-NOTHING (owner). Each division starts through its own `startDivision` call, in its own
//     transactions, so one refused division leaves the others started. Starting is independent per division: it moves one
//     division's status and appends one division's ledger events. The competition moves published -> live with the first
//     division that starts (`startDivision`'s own narrow promotion), never otherwise.
//  5. START COMPETITION ALSO PUBLISHES (owner, 2026-12-22; this action only - a single division's Start still leaves a draft a
//     draft, ruling 2026-09-20). Once at least one division has started, a DRAFT competition is published through the real
//     publish (`patchCompetition`, every check the competition PATCH makes) and then moved to live the same way. Nothing
//     started, nothing published. A refused publish is reported as refused, with its reason, and the started divisions stay
//     started - never rolled back, never reported as published.
//  2. A BLOCKED DIVISION IS NEVER TOUCHED. Every candidate is rehearsed first (`rehearseStartDivision`: Start's own checks
//     on a transaction it rolls back), and only a division the rehearsal passes is started. Without it, a refused Start
//     could still leave the first stage drawn (its quick-start Generate commits before the status transaction judges the
//     board). No check is skipped or worked around: no warning is acknowledged for the organiser, and a division Start
//     refuses is listed with the refusal its own /start answers with (`errorEnvelopeOf`), so the client words it with the
//     same helpers and links to the division page, where each refusal has its own way through.
//  3. THE GATES ARE NOT RE-IMPLEMENTED HERE. This module CHOOSES the divisions and CLASSIFIES the outcomes; every rule is
//     `startDivision`'s.
//  4. NO ENTITLEMENT GATE. It is a loop over an action the organiser can already take, free, N times by hand.
//
// Candidates are the divisions in `setup` or `scheduled` that are not archived (the console hides archived divisions). An
// `active` or `completed` division is listed as already started - never an error - so a second call is a report and
// starts nothing new.
import * as Sentry from "@sentry/nextjs";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { errorEnvelopeOf } from "@/server/api-v1/http";
import { log } from "@/server/logger";
import { rehearseStartDivision, startDivision } from "./schedule";
import { patchCompetition } from "./competitions";
import { scopeSatisfies } from "@/server/api-v1/key-scopes";

export type CompetitionStartOutcome = "ready" | "started" | "blocked" | "already_started" | "failed";

/** Why a division did not start: the refusal its own `POST /divisions/{id}/start` answers with. */
export interface CompetitionStartReason {
  status: number;
  code: string;
  message: string;
  extra?: Record<string, unknown>;
}

export interface CompetitionStartDivision {
  division_id: string;
  name: string;
  slug: string;
  /** The preview answers `ready`, `blocked`, `already_started` or `failed`; the start `started`, `blocked`,
   *  `already_started` or `failed`. `failed` is a server fault (5xx), never a refusal. */
  outcome: CompetitionStartOutcome;
  /** Present exactly when the outcome is `blocked` or `failed`. */
  reason?: CompetitionStartReason;
  /** Fixtures the start drew on the way (quick-start); present on `started` only. */
  generated?: number;
}

export interface CompetitionStartPreview {
  /** True when the start would also publish the competition: it is a draft and at least one division is ready. */
  publishes: boolean;
  ready: number;
  blocked: number;
  already_started: number;
  failed: number;
  divisions: CompetitionStartDivision[];
}

export interface CompetitionStartResult {
  started: number;
  blocked: number;
  already_started: number;
  failed: number;
  /** The competition's status after the run: `live` once any division has started from `published`, or from a draft
   *  this run published. */
  competition_status: string;
  /** What the run did to a draft competition: `published` (and live), `refused` (the publish's own refusal, the divisions
   *  that started stay started), or `unchanged` (not a draft, or nothing started). */
  publish: { outcome: "published" | "refused" | "unchanged"; reason?: CompetitionStartReason };
  divisions: CompetitionStartDivision[];
}

interface DivisionRow {
  id: string;
  name: string;
  slug: string;
  status: string;
}

const STARTED_STATUSES: ReadonlySet<string> = new Set(["active", "completed"]);

/** The competition's status and its divisions in the console's order, 404 when `auth` cannot see the competition. Read and
 *  released: each division's start opens its own `withTenant`, and nesting one inside this would pin a second pooled connection. */
async function competitionOf(auth: AuthCtx, competitionId: string): Promise<{ status: string; divisions: DivisionRow[] }> {
  return withTenant(auth.orgId, async (tx) => {
    const [competition] = await tx<{ id: string; status: string }[]>`select id, status from competitions where id = ${competitionId}`;
    if (!competition) throw new HttpError(404, "competition not found");
    const divisions = await tx<DivisionRow[]>`
      select id, name, slug, status from divisions
      where competition_id = ${competitionId} and archived_at is null
      order by created_at, id`;
    return { status: competition.status, divisions };
  });
}

/** A refusal (4xx) blocks the division; anything else is a fault of the operation, paged and logged as `v1` pages a 5xx
 *  (`reportServerFault`, http.ts), and the run goes on. The bulk route answers 200, so its own catch never sees this one. */
function classify(err: unknown, divisionId: string): { outcome: "blocked" | "failed"; reason: CompetitionStartReason } {
  const reason = reasonOf(err);
  if (reason.status < 500) return { outcome: "blocked", reason };
  Sentry.captureException(err);
  log.error({ err, divisionId }, "start_competition_division_failed");
  return { outcome: "failed", reason };
}

/** The refusal or fault as the route that refused would send it (`errorEnvelopeOf`). */
function reasonOf(err: unknown): CompetitionStartReason {
  const e = errorEnvelopeOf(err);
  return { status: e.status, code: e.code, message: e.message, ...(e.extra ? { extra: e.extra } : {}) };
}

/** The competition PATCH's door is `manage` (key-scopes.ts) while this route's is `score`: an API key below `manage` may
 *  start divisions here but not publish through the back of it (the SEC1 idiom, scoring.ts). Sessions pass - the route
 *  already admitted them as competition writers, which is what the PATCH asks of them too. */
function mayPublish(auth: AuthCtx): boolean {
  return auth.via !== "api_key" || scopeSatisfies(auth.keyScopes ?? [], "manage");
}

/** The competition's status now. */
async function competitionStatusNow(auth: AuthCtx, competitionId: string): Promise<string | null> {
  const [c] = await withTenant(auth.orgId, (tx) => tx<{ status: string }[]>`select status from competitions where id = ${competitionId}`);
  return c?.status ?? null;
}

/** Decision 5: a draft competition with a division just started is published, then live - both through `patchCompetition`,
 *  the competition PATCH's own usecase, so every check a publish makes is made here too. Called only once one has started.
 *
 *  The status is read again HERE, not taken from the start of the run: the run's starts take a while, and a second organiser's
 *  Start competition (another division) may have published the draft and moved it live meanwhile. Trusting the stale "draft"
 *  would PATCH live -> published -> live again, and fire COMPETITION_STARTED a second time (`patchCompetition` counts the move
 *  back to live as a change). Not a draft any more: nothing to publish. */
async function publishDraft(auth: AuthCtx, competitionId: string): Promise<CompetitionStartResult["publish"]> {
  if ((await competitionStatusNow(auth, competitionId)) !== "draft") return { outcome: "unchanged" };
  if (!mayPublish(auth)) {
    return { outcome: "refused", reason: reasonOf(new HttpError(403, "publishing the competition needs an API key with the manage scope")) };
  }
  try {
    await patchCompetition(auth, competitionId, { status: "published" });
  } catch (err) {
    const reason = reasonOf(err);
    if (reason.status >= 500) {
      Sentry.captureException(err);
      log.error({ err, competitionId }, "start_competition_publish_failed");
    }
    return { outcome: "refused", reason };
  }
  // Published; play has started, so live (`startDivision`'s rule for a published competition, ruling 2026-09-20). A refusal
  // here leaves it published, which the returned `competition_status` says - the publish itself did happen.
  try {
    await patchCompetition(auth, competitionId, { status: "live" });
  } catch (err) {
    Sentry.captureException(err);
    log.error({ err, competitionId }, "start_competition_live_failed");
  }
  return { outcome: "published" };
}

/** The division's status now, read after a refused start: another organiser may have started it in the meantime. */
async function statusNow(auth: AuthCtx, divisionId: string): Promise<string | null> {
  const [d] = await withTenant(auth.orgId, (tx) => tx<{ status: string }[]>`select status from divisions where id = ${divisionId}`);
  return d?.status ?? null;
}

function row(d: DivisionRow, outcome: CompetitionStartOutcome, more: Partial<CompetitionStartDivision> = {}): CompetitionStartDivision {
  return { division_id: d.id, name: d.name, slug: d.slug, outcome, ...more };
}

function count(divisions: readonly CompetitionStartDivision[], outcome: CompetitionStartOutcome): number {
  return divisions.filter((d) => d.outcome === outcome).length;
}

/** Which divisions Start competition would start now, which it would not and why, and which have started. Writes nothing. */
export async function previewCompetitionStart(auth: AuthCtx, competitionId: string): Promise<CompetitionStartPreview> {
  const divisions: CompetitionStartDivision[] = [];
  const competition = await competitionOf(auth, competitionId);
  for (const d of competition.divisions) {
    if (STARTED_STATUSES.has(d.status)) {
      divisions.push(row(d, "already_started"));
      continue;
    }
    try {
      const { alreadyStarted } = await rehearseStartDivision(auth, d.id);
      divisions.push(row(d, alreadyStarted ? "already_started" : "ready"));
    } catch (err) {
      const { outcome, reason } = classify(err, d.id);
      divisions.push(row(d, outcome, { reason }));
    }
  }
  const ready = count(divisions, "ready");
  return {
    publishes: competition.status === "draft" && ready > 0 && mayPublish(auth),
    ready,
    blocked: count(divisions, "blocked"),
    already_started: count(divisions, "already_started"),
    failed: count(divisions, "failed"),
    divisions,
  };
}

/** Start every ready division, one at a time; report each division's outcome. */
export async function startCompetition(auth: AuthCtx, competitionId: string): Promise<CompetitionStartResult> {
  const divisions: CompetitionStartDivision[] = [];
  const competition = await competitionOf(auth, competitionId);
  for (const d of competition.divisions) {
    if (STARTED_STATUSES.has(d.status)) {
      divisions.push(row(d, "already_started"));
      continue;
    }
    try {
      // Decision 2: rehearsed first, so a division Start would refuse is left exactly as it was.
      const { alreadyStarted } = await rehearseStartDivision(auth, d.id);
      if (alreadyStarted) {
        divisions.push(row(d, "already_started"));
        continue;
      }
      const out = await startDivision(auth, d.id);
      // `started: false` is a division someone else started between the rehearsal and this call.
      divisions.push(out.started ? row(d, "started", { generated: out.generated }) : row(d, "already_started"));
    } catch (err) {
      // Two organisers pressing at once: the other one's start landed between this rehearsal and this start, and its draw or
      // its board turned this call's step down. The division is running - report it as such, not as a refusal to fix.
      // A read that fails too (the database is the fault) leaves the first error to be classified.
      const now = await statusNow(auth, d.id).catch(() => null);
      if (now !== null && STARTED_STATUSES.has(now)) {
        divisions.push(row(d, "already_started"));
        continue;
      }
      const { outcome, reason } = classify(err, d.id);
      divisions.push(row(d, outcome, { reason }));
    }
  }
  const started = count(divisions, "started");
  // Nothing started, nothing published: a draft stays a draft (decision 5).
  // A competition that was not a draft when the run began is not read again (it cannot have become one by starting).
  const publish =
    started > 0 && competition.status === "draft" ? await publishDraft(auth, competitionId) : ({ outcome: "unchanged" } as const);
  return {
    started,
    blocked: count(divisions, "blocked"),
    already_started: count(divisions, "already_started"),
    failed: count(divisions, "failed"),
    competition_status: (await competitionStatusNow(auth, competitionId)) ?? "",
    publish,
    divisions,
  };
}
