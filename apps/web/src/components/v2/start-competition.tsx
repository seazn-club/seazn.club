"use client";

// Start competition (owner-approved 2026-12-22): a slim banner - "N divisions have not started" and the button - on Match Day
// (only there: owner, 2026-12-22), for the organiser who may start divisions, while any division has not started.
//
// The button opens a dialog that asks the server first (GET /competitions/{id}/start-preview, which rehearses each
// division's own Start and writes nothing) and lists every division as Ready, Blocked (the reason in plain words and a
// link to the division, where its Start offers the way through) or Already started. Confirm starts the ready ones (POST
// /competitions/{id}/start) and the dialog turns into the result: started, not started with the reason, already started.
// It never starts a blocked division and never answers a check for the organiser - no warning is acknowledged here.
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/ui/console-link";
import { ConfirmDialog } from "@/components/v2/confirm-dialog";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";
import { publishRefusalText, startCompetitionReasonText } from "@/components/v2/start-competition-reason";
import {
  closeAsked,
  startAnswered,
  startFailed,
  type DivisionOutcome,
  type Outcome,
  type Phase,
  type Preview,
  type Result,
} from "@/components/v2/start-competition-phase";

/** Ready (or started) first, then the ones that did not start, then the ones already running: what the organiser acts on leads. */
const ORDER: Record<Outcome, number> = { ready: 0, started: 0, blocked: 1, failed: 1, already_started: 2 };

const TONE: Record<Outcome, string> = {
  ready: "bg-emerald-50 text-emerald-700",
  started: "bg-emerald-50 text-emerald-700",
  blocked: "bg-amber-50 text-amber-800",
  failed: "bg-amber-50 text-amber-800",
  already_started: "bg-slate-100 text-slate-600",
};

export function StartCompetitionBanner({
  competitionId,
  orgSlug,
  compSlug,
  unstarted,
  className = "",
}: {
  competitionId: string;
  orgSlug: string;
  compSlug: string;
  /** Divisions in setup or scheduled (archived ones aside): the page's own count, read again after a start lands. */
  unstarted: number;
  className?: string;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: "closed" });

  async function open() {
    setPhase({ kind: "loading" });
    try {
      const preview = await apiV1<Preview>(`/api/v1/competitions/${competitionId}/start-preview`);
      // A dialog closed while the preview was in flight stays closed.
      setPhase((p) => (p.kind === "loading" ? { kind: "preview", preview, starting: false, error: false } : p));
    } catch {
      setPhase((p) => (p.kind === "loading" ? { kind: "loadFailed" } : p));
    }
  }

  async function confirm() {
    if (phase.kind !== "preview" || phase.preview.ready === 0) return;
    const preview = phase.preview;
    setPhase({ kind: "preview", preview, starting: true, error: false });
    try {
      const result = await apiV1<Result>(`/api/v1/competitions/${competitionId}/start`, { method: "POST" });
      setPhase((p) => startAnswered(p, result));
    } catch {
      setPhase((p) => startFailed(p));
    }
  }

  function close() {
    const next = closeAsked(phase);
    // Escape or the backdrop while the start is in flight: the dialog stays (start-competition-phase.ts).
    if (next === phase) return;
    const landed = phase.kind === "done";
    setPhase(next);
    // The page's own counts (this banner, the division pills) are server-read: read them again once something started.
    if (landed) router.refresh();
  }

  const labelOf = (o: Outcome, result: boolean): string =>
    o === "ready"
      ? msg("startAll.status.ready")
      : o === "started"
        ? msg("startAll.status.started")
        : o === "already_started"
          ? msg("startAll.status.alreadyStarted")
          : msg(result ? "startAll.status.notStarted" : "startAll.status.blocked");

  /** What happened to a draft competition: published, refused (the divisions stay started), or still a draft because nothing
   *  started. Nothing for a competition that was already published. */
  function publishLine(result: Result) {
    const { outcome } = result.publish;
    const text =
      outcome === "published"
        ? msg("startAll.result.published")
        : outcome === "refused"
          ? msg("startAll.result.publishFailed")
          : result.started === 0 && result.competition_status === "draft"
            ? msg("startAll.result.stillDraft")
            : null;
    if (text === null) return null;
    // A refused publish says why, under the line (the publish's own refusal; nothing more for a server fault).
    const why = outcome === "refused" ? publishRefusalText(result.publish.reason) : null;
    return (
      <p
        data-testid="start-competition-publish"
        data-outcome={outcome}
        className={outcome === "refused" ? "rounded-md bg-amber-50 px-2.5 py-1.5 text-amber-900" : "text-slate-700"}
      >
        {text}
        {why !== null && (
          <span data-testid="start-competition-publish-reason" className="mt-1 block text-xs [overflow-wrap:anywhere]">
            {why}
          </span>
        )}
      </p>
    );
  }

  function list(divisions: DivisionOutcome[], result: boolean) {
    const rows = [...divisions].sort((a, b) => ORDER[a.outcome] - ORDER[b.outcome]);
    return (
      <ul data-testid="start-competition-list" className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {rows.map((d) => (
          <li
            key={d.division_id}
            data-testid="start-competition-row"
            data-division-id={d.division_id}
            data-outcome={d.outcome}
            className="min-w-0 space-y-1 px-3 py-2.5"
          >
            <div className="flex min-w-0 items-center justify-between gap-3">
              <span className="min-w-0 truncate font-medium text-slate-800">{d.name}</span>
              <span className={`badge inline-flex shrink-0 items-center gap-1.5 normal-case ${TONE[d.outcome]}`}>
                <i aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
                {labelOf(d.outcome, result)}
              </span>
            </div>
            {d.reason && (
              <div className="flex flex-wrap items-center gap-x-3 text-xs">
                <p data-testid="start-competition-reason" className="min-w-0 text-amber-900 [overflow-wrap:anywhere]">
                  {startCompetitionReasonText(d.reason, msg, msgPlural, locale)}
                </p>
                <Link
                  href={routes.division(orgSlug, compSlug, d.slug)}
                  data-testid="start-competition-open-division"
                  className="inline-flex min-h-11 items-center font-medium text-purple-700 underline underline-offset-2 md:min-h-0"
                >
                  {msg("startAll.openDivision")}
                </Link>
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <div
        data-testid="start-competition-banner"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-purple-200 bg-purple-50 px-4 py-3 max-md:flex-col max-md:items-stretch ${className}`}
      >
        <p className="min-w-0 text-sm font-medium text-slate-800">{msgPlural("startAll.banner", unstarted)}</p>
        <button
          type="button"
          data-testid="start-competition-open"
          onClick={() => void open()}
          className="btn btn-primary border border-transparent max-md:min-h-11 max-md:w-full"
        >
          {msg("startAll.button")}
        </button>
      </div>

      {/* ONE dialog through every phase, so the sheet does not close and reopen as the preview lands or the start answers. */}
      {phase.kind !== "closed" && (
        <ConfirmDialog
          open
          testId="start-competition"
          title={msg(phase.kind === "done" ? "startAll.button" : "startAll.title")}
          confirmLabel={
            phase.kind === "preview"
              ? msgPlural("startAll.confirm", phase.preview.ready)
              : phase.kind === "loading"
                ? msg("startAll.button")
                : undefined
          }
          confirmDisabled={phase.kind !== "preview" || phase.preview.ready === 0}
          confirmVariant="primary"
          cancelLabel={phase.kind === "done" || phase.kind === "loadFailed" ? msg("startAll.close") : msg("board.cancel")}
          busy={phase.kind === "preview" && phase.starting}
          stackActions
          scrollBody
          onConfirm={() => void confirm()}
          onCancel={close}
        >
          {phase.kind === "loading" && <p role="status">{msg("startAll.checking")}</p>}
          {phase.kind === "loadFailed" && (
            <p role="alert" className="text-red-700">
              {msg("startAll.loadFailed")}
            </p>
          )}
          {phase.kind === "preview" && (
            <>
              {/* Start competition also publishes a draft (owner, 2026-12-22), and says so before the press. */}
              <p data-testid="start-competition-lead">{msg(phase.preview.publishes ? "startAll.leadDraft" : "startAll.lead")}</p>
              {phase.preview.ready === 0 && (
                <p data-testid="start-competition-none-ready" className="rounded-md bg-amber-50 px-2.5 py-1.5 text-amber-900">
                  {msg("startAll.noneReady")}
                </p>
              )}
              {list(phase.preview.divisions, false)}
              {phase.error && (
                <p role="alert" className="text-red-700">
                  {msg("startAll.reason.failed")}
                </p>
              )}
            </>
          )}
          {phase.kind === "done" && (
            <>
              <p role="status" data-testid="start-competition-summary" className="font-medium text-slate-800">
                {msgPlural("startAll.result.summary", phase.result.started)}
              </p>
              {publishLine(phase.result)}
              {list(phase.result.divisions, true)}
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
