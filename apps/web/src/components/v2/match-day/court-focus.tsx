"use client";
// Match Day's focused court (spec 2026-10-31 §6.2, task A3), one panel per state:
//  - playing: its live stream's preview when it has one to show (court-stream-preview.tsx, task A4), else the court card in play
//    (court-scoreboard.tsx: the score, one quiet line, Open pad); the queue;
//  - called: "Called: waiting for players", the match, Start match, Undo call (A1's DELETE …/call), the queue;
//  - free: "Court 5 is free" and the candidates (candidate-list.tsx);
//  - in use by another competition: greyed, named, no call. An editor gets the matches holding it, behind Show, each with
//    Open (blocker-list.tsx, spec 2026-12-01); a reader sent no list has nothing to press.
// On a phone it is a full screen of its own with "‹ All courts" back; from md it is the right-hand column.
// A refused call or undo is held ABOVE the state panels (`notice`, kept by the shell per court): the refusal triggers a
// refresh, and the refresh can change the court's state and unmount the panel that was refused (review M5).
//
// Court card, Option A (owner rulings 2026-12-22): the card keeps ONE filled button. A called match's is Start match - the match's
// pad, opened to start it (`START_ON_OPEN`: the console presses its own Start, so a tennis toss question, the division's own "Start
// this division?" confirmation and every refusal are the console's, never a copy here). The side jobs are in ONE "Court tools" menu
// by the heading (court-tools.tsx): "Stream this court", "Scoring QR" (the scorer's QR - spec §2, §9 - in a sheet: the
// console's own Remote scoring panel, ENSURE'd as it opens, so it never kills a printed sheet; the desk's "No scorer" mark rides on
// the item), and while a match is only called, Open pad without starting it. In play, Open pad is the card's own button instead.
//
// Court stream (spec 2026-11-14 §5; web plan Task 12): a court with no link offers "Stream this court" in Court tools (a writer of an
// unfrozen competition; court-stream-sheet.tsx); a linked court shows its band under the header — the phone's status chip, the channel,
// how long the link works — with "Show court QR" and "Stop streaming" for a writer; and its current and queued matches carry the
// Stream switch (court-stream-switch.tsx; the rule is `switchSpec`, lib/match-day/court-stream.ts). A view-only or frozen desk reads the
// status and nothing that writes. A candidate row of a LINKED court carries the switch too (ruling O14, 2026-11-16, superseding R11:
// the day's first match is switched on before it is called; candidate-list.tsx `CandidateSwitch`).
//
// Task B4 (owner ruling Q1):
//  - a match playing on NO court (an untimed bracket match, an online board) opens `NoCourtFocus`: the playing court's own
//    panel — its court card or live stream, Court tools with the scorer's QR — with no queue and nothing to call;
//  - a view-only reader (`ctx.readOnly`: an org member who may view but not edit) sees every panel with nothing that writes:
//    no Undo call, no Call (candidate-list.tsx), no scorer QR (showing it mints a link), no Start match and no stream
//    settings; the card's button reads "Open match", since the console decides what that reader may do there. The server refuses
//    every one of those writes on its own (read-only-staff.test.ts); hiding them is the page being honest, not the guard.
//  - a billing-frozen competition (`ctx.frozen`, task F1) offers no Undo call and no Call: the server refuses both (402). It
//    still SCORES (Match Day PB2, owner 2026-11-02, option A — scoring.ts asks no freeze), so Start match, the scorer QR and Open
//    pad stay. It offers no "Stream this court" (PB2, "hide": a new stream 402s); a stream already up still shows, with its settings.
import { useEffect, useRef, useState } from "react";
import Link from "@/components/ui/console-link";
import { apiV1 } from "@/lib/client-v1";
import type { Currency } from "@/lib/currency";
import type { StreamCostTable } from "@/server/relay/domain/stream-cost";
import { fmtPublicTime } from "@/lib/format";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { routes } from "@/lib/routes";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { ATTENTION_SEVERITY } from "@/lib/division-phase";
import type { MatchDayCourt, MatchDayFixture, ScorerAttention } from "@/lib/match-day/types";
import { closureText, courtScorerAttention, matchLabel, matchMeta, streamPreviewOf } from "@/lib/match-day/view";
import {
  COURT_SHEET_PAIR_POLL_MAX_MS, COURT_SHEET_PAIR_POLL_MS, canLinkCourt, canWriteCourtStream, courtAwaitsPhone, courtPairSeen, switchSpec,
} from "@/lib/match-day/court-stream";
import { START_ON_OPEN } from "@/lib/match-day/start-on-open";
import { closeCodeOnPair, type PairSeen } from "@/lib/stream-pair";
import { venueNoun } from "@/lib/venue";
import { BlockerList } from "./blocker-list";
import { FreeCourt } from "./candidate-list";
import { ClosureLine } from "./court-list";
import { failureMessage } from "./call-sheet";
import { CourtScoreboard } from "./court-scoreboard";
import { CourtStreamPreview } from "./court-stream-preview";
import { CourtStreamBand, CourtStreamSheet } from "./court-stream-sheet";
import { CourtStreamSwitch } from "./court-stream-switch";
import { CourtTools, ScoringLinkSheet, type CourtToolItem } from "./court-tools";
import { FocusPanel } from "./focus-panel";
import { MatchRoundChip } from "./round-chip";
import { Queue } from "./court-queue";
import { ScorerMark } from "./scorer-mark";
import { CalledStartMatch } from "./called-start-match";
import type { DivisionStartIn } from "@/components/v2/fixture-console";

/** What every Match Day panel reads: where it is, who reads it, and in which zone its times print. */
export interface MatchDayCtx {
  competitionId: string;
  orgSlug: string;
  compSlug: string;
  locale: Locale;
  /** The organisation's zone: the view's `tz`, which its date label is in. */
  tz: string;
  /** The `ui` dictionary's `matchDay.*` keys. */
  dict: Dict;
  /** The `public` dictionary's scoreboard keys, for `LiveScoreBody`. */
  scoreDict: Dict;
  /** The organisation's plan class: the scorer QR's paywall copy (`DeviceLinkPanel`). */
  viewerPlan: ViewerPlan;
  /** A view-only reader (B4, owner ruling Q1b): every panel shows, nothing that writes does. */
  readOnly: boolean;
  /** The competition is BILLING-frozen (over its organisation's `competitions.max_active`; task F1): the server refuses a call
   *  and its Undo with a 402, so neither is offered, nor "+ Connect a stream" (a new stream 402s, PB2). The fact the competition
   *  page reads (`getCompetition(…).frozen`). The scorer QR, the pad and a stream already up stay: a frozen competition scores. */
  frozen: boolean;
  /** The organisation, for the channels a court may stream to (`/orgs/{id}/stream-targets`). Absent where the mount has none to
   *  give: "Stream this court" is then not offered (the page passes it). */
  orgId?: string;
  /** The currency the organisation is charged in (`preferredCurrency`), for the credits chooser inside Online Chess's pay-and-open receipt. Absent
   *  where the mount has none to give: a short balance then links to the credits page instead. */
  currency?: Currency;
  /** Discount switch Task 3b: the sale on the Seazn credit packs (the match-day page's read), for the same chooser's tiles. Absent or null: no sale. */
  discountPercent?: number | null;
  /** PR 4 D3 (m9): what a stream to each kind of destination costs on this competition (the match-day page reads it for an organiser, once).
   *  The court sheet's radios draw a cost line from it. Absent where the mount has none to give: no line is drawn. */
  streamCosts?: StreamCostTable;
  /** The view's server `now` (ISO): what a linked court's tail countdown (O16) is anchored to. Absent where the mount has none: the
   *  court then draws no countdown. */
  viewNow?: string;
  /** A linked court's tail countdown reached 0 (B2): the desk reads the day again. Absent where the mount does not refresh. */
  onTailEnd?: () => void;
  /** Owner rulings 2026-12-22: per division, what a called court's Start match needs to ask the division's own Start first, over
   *  Match Day (the shell's `divisionStartsAsked`). A division absent here is not asked: Start match goes to the pad as before. */
  divisionStarts?: Readonly<Record<string, DivisionStartIn>>;
}

/** Two reads of a court's phone name the same pairing (or both none). */
const samePair = (a: PairSeen, b: PairSeen): boolean => (a === null || b === null ? a === b : a.id === b.id);

/** The match's console page: its pad and its per-match stream panel. */
export function fixtureHref(ctx: MatchDayCtx, f: MatchDayFixture): string {
  return routes.fixture(ctx.orgSlug, ctx.compSlug, f.division_slug, f.fixture_no);
}

export function CourtFocus({
  ctx,
  court,
  backLabel,
  onBack,
  onChanged,
  onRead,
  onSheetCourt,
  onRefused,
  notice = null,
  onDismissNotice = () => {},
  refreshKey,
  divisions,
  hiddenOnPhone = false,
}: {
  ctx: MatchDayCtx;
  court: MatchDayCourt;
  /** "All courts", in the courts' own noun. */
  backLabel: string;
  onBack: () => void;
  /** A call or an undo landed: refresh the view now. */
  onChanged: () => void;
  /** Read the day again, nothing else (unlike `onChanged`, it keeps this court's notice). The court's QR sheet reads through it while
   *  it waits for the phone (Task 35 Part B); with none handed (a static mount), nothing polls. */
  onRead?: () => void;
  /** P1: the court whose QR sheet is open (null when none is), told on every change so the shell can pin the focus on it: the default
   *  focus is the first court of a list a poll re-orders, and the sheet would vanish with the court it was opened on. With none
   *  handed (a static mount) nothing is pinned. */
  onSheetCourt?: (courtId: string | null) => void;
  /** A call or an undo was refused, in the organiser's words: the shell keeps it for this court and refreshes. */
  onRefused: (message: string) => void;
  /** This court's last refusal, kept through refreshes until dismissed or another court is opened. */
  notice?: string | null;
  onDismissNotice?: () => void;
  /** Changes on every poll, so the free court's candidates follow the day. */
  refreshKey: string;
  divisions: ReadonlySet<string> | null;
  /** On a phone the list is home: the court opens over it only once tapped. */
  hiddenOnPhone?: boolean;
}) {
  const { dict } = ctx;
  const f = court.current;
  const preview = court.state === "playing" && f !== null ? streamPreviewOf(f) : null;
  // The court stream sheet (link, or its QR again) is the focus's: linking refreshes the board and turns "Stream this court" into the
  // band, so a sheet owned by either would be unmounted mid-QR. Kept for the court it was opened on.
  const [sheet, setSheet] = useState<{ courtId: string; linkId: string | null } | null>(null);
  // "Scoring QR"'s sheet, for the court AND the match it was opened on: the court's next match never shows this one's link, and a
  // focus that moves to another court lets it go (adjusted while rendering, as `pairSeen` below), so coming back never reopens it.
  const [scoringFor, setScoringFor] = useState<{ courtId: string; fixtureId: string } | null>(null);
  if (scoringFor !== null && (scoringFor.courtId !== court.court_id || f?.id !== scoringFor.fixtureId)) setScoringFor(null);
  // Task 35 Part B (owner 2026-11-24, "...and also in match day court scanning"): the sheet closes by itself, ONCE, when this court's
  // phone pairs while it is open — the read goes from no phone to a phone, or to another link's phone (`closeCodeOnPair` over
  // `courtPairSeen`). A re-read of the same phone closes nothing, so "Show court QR" opens it again and it stays. Adjusted while
  // rendering (React's "storing information from previous renders"), and keyed by the court: a pairing read while ANOTHER court is
  // focused is never this court's.
  const pair = courtPairSeen(court.stream_link);
  const [pairSeen, setPairSeen] = useState<{ courtId: string; pair: PairSeen }>({ courtId: court.court_id, pair });
  if (pairSeen.courtId !== court.court_id || !samePair(pairSeen.pair, pair)) {
    setPairSeen({ courtId: court.court_id, pair });
    if (pairSeen.courtId === court.court_id && sheet?.courtId === court.court_id && closeCodeOnPair(pairSeen.pair, pair)) setSheet(null);
  }
  // While the open sheet waits for the court's phone (linked, and its phone unpaired or offline: `courtAwaitsPhone`), the day is
  // read (`onRead`) every COURT_SHEET_PAIR_POLL_MS so the pairing that closes it shows within one read — the band's own poll is 90 s
  // on a quiet day — for at most COURT_SHEET_PAIR_POLL_MAX_MS, after which the band's cadence carries on alone (T35 review m4).
  // Nothing else polls here: no sheet, a phone that answers, a court not linked yet, or no reader handed. A hidden tab reads
  // nothing (the band's rule). The shell hands `onRead` as a fresh arrow each render, so the poll calls the latest one through a
  // ref and a re-render does not restart its cadence.
  const waitingForPhone =
    onRead !== undefined && sheet?.courtId === court.court_id && canWriteCourtStream(ctx) && courtAwaitsPhone(court.stream_link);
  const latestRead = useRef(onRead);
  useEffect(() => {
    latestRead.current = onRead;
  });
  // P1: tell the shell which court's sheet is open, whichever way it opened or closed (a press, the pair-close above, a Close). The
  // cleanup clears it, so an unmounted focus never leaves a pin behind. Either sheet pins: the court stream's and Scoring QR's, which
  // would otherwise vanish mid-scan when a poll re-orders the list and the default focus moves (Opus review, IMPORTANT 2).
  const sheetCourtId = sheet?.courtId ?? scoringFor?.courtId ?? null;
  const latestSheetCourt = useRef(onSheetCourt);
  useEffect(() => {
    latestSheetCourt.current = onSheetCourt;
  });
  useEffect(() => {
    latestSheetCourt.current?.(sheetCourtId);
    return () => latestSheetCourt.current?.(null);
  }, [sheetCourtId]);
  useEffect(() => {
    if (!waitingForPhone) return;
    const opened = Date.now();
    const id = setInterval(() => {
      if (Date.now() - opened > COURT_SHEET_PAIR_POLL_MAX_MS) {
        clearInterval(id);
        return;
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      latestRead.current?.();
    }, COURT_SHEET_PAIR_POLL_MS);
    return () => clearInterval(id);
  }, [waitingForPhone]);
  return (
    // Keyed by the court: this component stays mounted from one court to the next (its open sheet and its pairing are kept per court), and the
    // next court's panel starts at its top.
    <FocusPanel
      key={court.court_id}
      testAttrs={{ "data-court-id": court.court_id, "data-state": court.state }}
      label={court.court_name}
      hiddenOnPhone={hiddenOnPhone}
    >
      <BackButton label={backLabel} onBack={onBack} />

      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold text-purple-950">{court.court_name}</h2>
          <p className="truncate text-xs text-slate-600">
            <span>{t(dict, `matchDay.noun.${court.sport_noun}`)}</span> · <span>{court.venue_name}</span>
          </p>
          {court.closure !== null && (
            <ClosureLine kind={court.closure.kind} text={closureText(dict, court.closure, ctx.locale, ctx.tz) ?? ""} className="mt-1" />
          )}
        </div>
        <CourtTools
          ctx={ctx}
          items={courtToolItems(
            ctx,
            court,
            () => setSheet({ courtId: court.court_id, linkId: null }),
            (fixtureId) => setScoringFor({ courtId: court.court_id, fixtureId }),
          )}
        />
      </header>

      {court.stream_link !== null && (
        <CourtStreamBand
          ctx={ctx}
          court={court}
          link={court.stream_link}
          onShowQr={() => setSheet({ courtId: court.court_id, linkId: court.stream_link!.link_id })}
          onChanged={onChanged}
        />
      )}
      {sheet !== null && sheet.courtId === court.court_id && canWriteCourtStream(ctx) && (
        <CourtStreamSheet ctx={ctx} court={court} linkId={sheet.linkId} onClose={() => setSheet(null)} onChanged={onChanged} />
      )}
      {f !== null && scoringFor !== null && scoringFor.fixtureId === f.id && offersScoringLink(ctx, court.state) && (
        <ScoringLinkSheet ctx={ctx} fixture={f} onClose={() => setScoringFor(null)} onChanged={onChanged} />
      )}

      {notice !== null && (
        <div
          role="alert"
          data-testid="md-notice"
          className="flex min-w-0 items-start justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 ring-1 ring-inset ring-red-100"
        >
          <p className="min-w-0 py-1 [overflow-wrap:anywhere]">{notice}</p>
          <button
            type="button"
            onClick={onDismissNotice}
            className="-my-1 inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-xs font-semibold text-red-800 hover:bg-red-100"
          >
            {t(dict, "matchDay.notice.dismiss")}
          </button>
        </div>
      )}

      {court.state === "playing" && f !== null && (
        <>
          <PlayingCard ctx={ctx} fixture={f} preview={preview} label={t(dict, "matchDay.focus.scoreboard", { court: court.court_name })}
            previewLabel={t(dict, "matchDay.preview.label", { court: court.court_name })} />
          <MatchStreamSwitch ctx={ctx} court={court} fixture={f} onChanged={onChanged} onRefused={onRefused} />
        </>
      )}
      {court.state === "called" && f !== null && <CalledPanel ctx={ctx} fixture={f} onChanged={onChanged} onRefused={onRefused} />}
      {court.state === "called" && f !== null && <MatchStreamSwitch ctx={ctx} court={court} fixture={f} onChanged={onChanged} onRefused={onRefused} />}
      {court.state === "free" && (
        <FreeCourt
          key={court.court_id}
          ctx={ctx}
          court={court}
          refreshKey={refreshKey}
          divisions={divisions}
          onChanged={onChanged}
          onRefused={onRefused}
        />
      )}
      {court.state === "in_use_elsewhere" && (
        <div className="min-w-0 rounded-2xl border border-dashed border-slate-300 bg-slate-100 p-5 text-slate-600">
          <p className="text-lg font-semibold text-slate-700 [overflow-wrap:anywhere]">
            {t(dict, "matchDay.state.inUse", { competition: court.in_use_by ?? "" })}
          </p>
          <p className="mt-1 text-sm">{t(dict, "matchDay.inUse.body")}</p>
          {/* An editor's list of the matches holding this court. Read with a fallback: the poll's shape check does not ask
              for it, so a server older than the page (a rolling deploy) may send none. Keyed by the court: another in-use
              court opens closed. */}
          {(court.in_use_blockers ?? []).length > 0 && (
            <div className="mt-3 min-w-0">
              <BlockerList key={court.court_id} ctx={ctx} blockers={court.in_use_blockers} scope="court" />
            </div>
          )}
        </div>
      )}

      {court.state !== "free" && <Queue ctx={ctx} court={court} onChanged={onChanged} onRefused={onRefused} />}
    </FocusPanel>
  );
}

/**
 * A match playing on NO court (task B4, owner ruling Q1: an untimed bracket match, an online board). The playing court's own
 * panel — the match, its scoreboard (or its live stream's preview), the scorer's QR (hideable, as on a court) — with no queue
 * and nothing to call: there is no court to queue on, or to call onto. On a phone it is a full screen of its own, like a court.
 */
export function NoCourtFocus({
  ctx,
  fixture: f,
  backLabel,
  onBack,
  onChanged,
  hiddenOnPhone = false,
}: {
  ctx: MatchDayCtx;
  fixture: MatchDayFixture;
  backLabel: string;
  onBack: () => void;
  /** A scorer link made or revoked here: refresh the view now (a live link is a scorer, so the mark goes). */
  onChanged: () => void;
  hiddenOnPhone?: boolean;
}) {
  const { dict } = ctx;
  const match = matchLabel(dict, f);
  const preview = streamPreviewOf(f);
  const [scoringFor, setScoringFor] = useState<string | null>(null);
  // Fix round 1, R3: its own sport's word ("Playing, no board" for an online chess match).
  const title = t(dict, `matchDay.noCourt.title.${venueNoun(f.sport_key)}`);
  return (
    <FocusPanel testAttrs={{ "data-state": "playing", "data-no-court": "true", "data-fixture-id": f.id }} label={title} hiddenOnPhone={hiddenOnPhone}>
      <BackButton label={backLabel} onBack={onBack} />
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <h2 className="min-w-0 truncate text-xl font-semibold text-purple-950">{title}</h2>
        <CourtTools ctx={ctx} items={ctx.readOnly ? [] : [scoringLinkItem(ctx, f, f.scorer_attention, setScoringFor)]} />
      </header>
      {scoringFor === f.id && !ctx.readOnly && (
        <ScoringLinkSheet ctx={ctx} fixture={f} onClose={() => setScoringFor(null)} onChanged={onChanged} />
      )}
      <PlayingCard
        ctx={ctx}
        fixture={f}
        preview={preview}
        label={t(dict, "matchDay.noCourt.scoreboard", { match })}
        previewLabel={t(dict, "matchDay.noCourt.preview", { match })}
      />
    </FocusPanel>
  );
}

/** "‹ All courts": a phone's way back to the list. Shared with the online panels (online-focus.tsx). */
export function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button
      type="button"
      data-testid="md-back"
      onClick={onBack}
      className="-ml-2 inline-flex min-h-11 items-center gap-1 justify-self-start rounded-lg px-2 text-sm font-medium text-purple-700 hover:bg-purple-50 md:hidden"
    >
      <span aria-hidden>‹</span>
      {label}
    </button>
  );
}

/** Whether "Scoring QR" is offered: a writer's, for a match called or in play (showing it mints a link). A billing-frozen
 *  competition still scores (PB2), so it is offered there too. */
function offersScoringLink(ctx: MatchDayCtx, state: MatchDayCourt["state"]): boolean {
  return !ctx.readOnly && (state === "playing" || state === "called");
}

/** "Scoring QR", with the desk's scorer mark on it while nobody is scoring (§9). */
function scoringLinkItem(
  ctx: MatchDayCtx,
  f: MatchDayFixture,
  attention: ScorerAttention | null,
  open: (fixtureId: string) => void,
): CourtToolItem {
  return {
    testId: "md-scoring-link",
    label: t(ctx.dict, "matchDay.tools.scoringLink"),
    hint: t(ctx.dict, "matchDay.tools.scoringLinkHint", { match: matchLabel(ctx.dict, f) }),
    dialog: true,
    mark: attention === null ? undefined : <ScorerMark dict={ctx.dict} kind={attention} severity={ATTENTION_SEVERITY[attention]} />,
    onSelect: () => open(f.id),
  };
}

/** A court's Court tools, in order: Stream this court, Scoring QR, and for a match only called, Open pad without
 *  starting it (in play the card's own button opens the pad, so the menu does not repeat it). */
function courtToolItems(
  ctx: MatchDayCtx,
  court: MatchDayCourt,
  openStream: () => void,
  openScoring: (fixtureId: string) => void,
): CourtToolItem[] {
  const f = court.current;
  const items: CourtToolItem[] = [];
  if (canLinkCourt(ctx, court)) {
    items.push({
      testId: "md-cs-link",
      label: t(ctx.dict, "matchDay.courtStream.link"),
      hint: t(ctx.dict, "matchDay.tools.streamHint"),
      dialog: true,
      onSelect: openStream,
    });
  }
  if (f !== null && offersScoringLink(ctx, court.state)) items.push(scoringLinkItem(ctx, f, courtScorerAttention(court), openScoring));
  if (f !== null && court.state === "called" && !ctx.readOnly) {
    items.push({
      testId: "md-tools-open-pad",
      label: t(ctx.dict, "matchDay.focus.openPad"),
      hint: t(ctx.dict, "matchDay.tools.openPadHint"),
      href: fixtureHref(ctx, f),
    });
  }
  return items;
}

/** The match in play: its live stream's preview when it has one to show, with Open pad under it, else the court card. */
function PlayingCard({
  ctx,
  fixture,
  preview,
  label,
  previewLabel,
}: {
  ctx: MatchDayCtx;
  fixture: MatchDayFixture;
  preview: ReturnType<typeof streamPreviewOf>;
  label: string;
  previewLabel: string;
}) {
  const padHref = fixtureHref(ctx, fixture);
  if (preview === null) {
    return (
      <CourtScoreboard
        fixture={fixture}
        label={label}
        padHref={padHref}
        dict={ctx.dict}
        scoreDict={ctx.scoreDict}
        locale={ctx.locale}
        tz={ctx.tz}
        readOnly={ctx.readOnly}
      />
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      <CourtStreamPreview
        fixture={fixture}
        preview={preview}
        label={previewLabel}
        streamHref={`${padHref}?stream=open`}
        dict={ctx.dict}
        scoreDict={ctx.scoreDict}
        readOnly={ctx.readOnly}
      />
      <Link href={padHref} data-testid="md-open-pad" className="btn btn-ghost min-h-11 w-full justify-center">
        {t(ctx.dict, ctx.readOnly ? "matchDay.focus.openMatch" : "matchDay.focus.openPad")}
      </Link>
    </div>
  );
}

/** The current match's Stream switch: on a linked court always, on an unlinked one only while it is ON, locked (`switchSpec`). */
function MatchStreamSwitch({ ctx, court, fixture, onChanged, onRefused }: { ctx: MatchDayCtx; court: MatchDayCourt; fixture: MatchDayFixture; onChanged: () => void; onRefused: (message: string) => void }) {
  const spec = switchSpec(fixture, court.stream_link !== null, canWriteCourtStream(ctx));
  if (spec === null) return null;
  return (
    <div data-testid="md-cs-current" className="min-w-0 rounded-xl px-3 ring-1 ring-inset ring-purple-100">
      <CourtStreamSwitch key={fixture.id} ctx={ctx} fixture={fixture} spec={spec} onChanged={onChanged} onRefused={onRefused} />
    </div>
  );
}

/** A called match not started yet, and the way back: Undo call restores its old court and time (A1). Undo is refused
 *  NOT_CALLED once the scorer has started or the board has moved the match; the refusal's words go to the court focus
 *  (`onRefused`), which keeps them through the refresh that shows what is true now. */
function CalledPanel({
  ctx,
  fixture,
  onChanged,
  onRefused,
}: {
  ctx: MatchDayCtx;
  fixture: MatchDayFixture;
  onChanged: () => void;
  onRefused: (message: string) => void;
}) {
  const { dict } = ctx;
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await apiV1(`/api/v1/fixtures/${fixture.id}/call`, { method: "DELETE" });
      onChanged();
    } catch (err) {
      onRefused(failureMessage(ctx, err));
    } finally {
      setBusy(false);
    }
  };
  const padHref = fixtureHref(ctx, fixture);
  // Never for a billing-frozen competition (the server's /start refuses it; the page reads none, this holds a frozen state learnt since).
  const offer = ctx.frozen ? undefined : ctx.divisionStarts?.[fixture.division_id];
  return (
    <div data-testid="md-called-panel" className="min-w-0 rounded-2xl bg-court p-4 text-court-ink shadow-lg sm:p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-300">
        <span aria-hidden className="h-2 w-2 rounded-full bg-amber-400" />
        {t(dict, "matchDay.called.title")}
      </p>
      <p className="mt-3 font-display text-2xl font-semibold [overflow-wrap:anywhere] sm:text-3xl">
        <MatchRoundChip round={fixture.round} tone="dark" /> {matchLabel(dict, fixture)}
      </p>
      <p className="mt-1 text-sm text-court-muted [overflow-wrap:anywhere]">{matchMeta(fixture)}</p>
      {fixture.called_at !== null && (
        <p className="mt-3 text-sm text-court-muted">
          {t(dict, "matchDay.called.at", { time: fmtPublicTime(ctx.locale, ctx.tz, fixture.called_at) })}
        </p>
      )}
      {/* The card's one filled button: the pad, opened to start the match (the console presses its own Start). A view-only
          reader gets the match's page instead, where the console decides what they may do. In a division nobody has started, with
          none of its matches under way, the press asks the division's own Start first, here (`CalledStartMatch`). */}
      {ctx.readOnly ? (
        <Link
          href={padHref}
          data-testid="md-open-pad"
          className="btn mt-4 min-h-11 w-full justify-center border border-white/30 text-court-ink hover:bg-white/10"
        >
          {t(dict, "matchDay.focus.openMatch")}
        </Link>
      ) : offer !== undefined ? (
        <CalledStartMatch ctx={ctx} padHref={padHref} offer={offer} />
      ) : (
        <Link href={`${padHref}${START_ON_OPEN}`} data-testid="md-start-match" className="btn btn-primary mt-4 min-h-11 w-full justify-center">
          {t(dict, "matchDay.called.start")}
        </Link>
      )}
      {!ctx.readOnly && !ctx.frozen && (
        <div className="mt-1 flex justify-center">
          <button
            type="button"
            data-testid="md-undo-call"
            disabled={busy}
            onClick={() => void undo()}
            className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm text-court-muted underline underline-offset-2 hover:text-court-ink disabled:opacity-60"
          >{busy ? t(dict, "matchDay.called.undoing") : t(dict, "matchDay.called.undo")}</button>
        </div>
      )}
    </div>
  );
}
