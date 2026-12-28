"use client";

// The organiser's ladder, on the division's Fixtures tab (W7b T6; owner's option B "a ladder and its challenges"). From `lg` the ladder stands on the
// left and its open challenges, with the New challenge form under them, on the right; below that the two are tabs, Challenges first, and the form
// opens in a sheet.
//
// The page hands it the whole ladder (`organiserLadder`, what GET /stages/{id}/ladder answers): who stands where, who may challenge whom and why
// not. Nothing here works out a rule. Every write, refused or not, asks the page for the ladder again, and until that arrives every action is
// switched off.
// A challenge asks no plan: the plan is asked when a ladder is CREATED, so one that exists keeps taking challenges after an Event Pass has ended
// or Pro has been left (Event Pass programme C4, owner 2026-12-08). Putting a player back can meet the plan's size, and then says so as the
// Entrants tab does.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { Settings2 } from "lucide-react";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { useConfirm } from "@/components/ui/confirm-provider";
import { CHIP_BASE, CHIP_STYLE } from "@/components/ui/status-chip-style";
import { UpgradeGate } from "@/components/upgrade-gate";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { ladderErrorMessage } from "@/lib/ladder-error";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import type { ViewerPlan } from "@/lib/viewer-plan";
import type { OrganiserLadder, OrganiserLadderRung } from "@/server/usecases/ladder";
import type { LadderQueueItem } from "@/server/usecases/ladder-selfserve";
import { ChallengeForm, chosen, NO_DRAFT, type ChallengeDraft } from "./ladder/challenge-form";
import { DecisionQueue } from "./ladder/decision-queue";
import { MoveDialog } from "./ladder/move-dialog";
import { OpenChallenges, pairOf, type OpenChallenge } from "./ladder/open-challenges";
import { RungList } from "./ladder/rung-list";
import { SettingsCard, useRulesLine } from "./ladder/settings-card";
import { challengeWhy, dayOf, ownBlock, placeWhy, type Speech } from "./ladder/words";
import { reinstateQuestion } from "./reinstate-question";
import { WithdrawalEffect } from "./withdrawal-effect";

const TABS = ["challenges", "ladder"] as const;
type Tab = (typeof TABS)[number];

export interface LadderPanelProps {
  stageId: string;
  stageName: string;
  /** Null when the ladder could not be read. */
  view: OrganiserLadder | null;
  /** What waits for the organiser's decision; null when that could not be read. */
  queue: LadderQueueItem[] | null;
  /** A match's own page, by its id. */
  matchHref: Readonly<Record<string, string>>;
  /** The public dictionary's `ladder.how.*`: the settings show the rules as the public page words them. */
  publicWords: Dict;
  /** A match of this ladder can end level. */
  draws: boolean;
  // An explicit prop from the division page (an RSC), never useLocale(): useLocale() throws outside a <DictProvider>, and this panel renders in
  // places that have none. Same contract as ProgressionPanel's own `locale`.
  locale: Locale;
  /** The division's time zone. */
  tz: string;
  canEdit: boolean;
  viewerPlan: ViewerPlan;
}

export function LadderPanel({ view, stageId, stageName, ...rest }: LadderPanelProps) {
  const msg = useMsg();
  return (
    <section className="mb-6 min-w-0 space-y-3" data-testid="ladder-panel" aria-labelledby={`ladder-${stageId}`}>
      <h2 id={`ladder-${stageId}`} className="text-lg font-semibold text-slate-900 [overflow-wrap:anywhere]">
        {stageName}
      </h2>
      {view === null ? (
        <p role="alert" className="card p-4 text-sm text-slate-700">
          {msg("ladder.unreadable")}
        </p>
      ) : (
        <LadderConsole stageId={stageId} view={view} {...rest} />
      )}
    </section>
  );
}

export function LadderConsole({ stageId, view, queue, matchHref, publicWords, draws, locale, tz, canEdit, viewerPlan }: Omit<LadderPanelProps, "view" | "stageName"> & { view: OrganiserLadder }) {
  const msg = useMsg();
  const plurals = useMsgPlural();
  const confirm = useConfirm();
  const router = useRouter();
  const speech: Speech = { msg, locale, tz };
  const rules = useRulesLine(view.settings, speech);
  const editable = canEdit && !view.finished;
  // The lock stops challenges, placements and Away. Results, settings, leaving and coming back go on.
  const open = editable && !view.schedule_locked;
  const enough = view.rungs.length > 1;

  const [tab, setTab] = useState<Tab>(view.rungs.length === 0 ? "ladder" : "challenges");
  const [draft, setDraft] = useState<ChallengeDraft>(NO_DRAFT);
  const [sheet, setSheet] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The form says its own refusal, where the organiser is looking; the move dialog and the settings keep theirs.
  const [formError, setFormError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const inFlight = useRef(false);

  // A row's action can be far down a long ladder, and its refusal stands at the top.
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== null || paywall !== null) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error, paywall]);

  function refusal(err: unknown): string {
    if (!(err instanceof ApiV1Error)) return msg("ladder.failed");
    if (err.code === SCHEDULE_LOCKED_CODE) return msg("stage.error.scheduleFrozen");
    return ladderErrorMessage(locale, err.code, err.extra, err.message);
  }

  /** One write at a time. Null when it went through, otherwise why not, in words. */
  async function write(url: string, method: "POST" | "PATCH", json?: unknown): Promise<string | null> {
    if (inFlight.current) return msg("ladder.failed");
    inFlight.current = true;
    setSaving(true);
    setPaywall(null);
    try {
      await apiV1(url, { method, json });
      return null;
    } catch (err) {
      if (!(err instanceof ApiV1Error) || err.code !== "PAYMENT_REQUIRED") return refusal(err);
      setPaywall(String(err.extra.feature_key ?? ""));
      return msg("ladder.failed");
    } finally {
      inFlight.current = false;
      setSaving(false);
      startRefresh(() => router.refresh());
    }
  }

  const ladderUrl = `/api/v1/stages/${stageId}/ladder`;
  async function act(url: string, method: "POST" | "PATCH", json?: unknown) {
    setError(null);
    setError(await write(url, method, json));
  }

  const formId = `ladder-challenge-${stageId}`;
  const settingsId = `ladder-settings-${stageId}`;
  const { from, to } = chosen(view, draft);

  /** A refusal is about the two who were picked. */
  function pick(next: ChallengeDraft) {
    setFormError(null);
    setDraft(next);
  }

  function openForm(challenger?: string) {
    pick(challenger === undefined ? draft : { challenger, opponent: "" });
    const field = document.getElementById(`${formId}-who`);
    if (field === null || field.offsetParent === null) return setSheet(true);
    field.scrollIntoView({ block: "center" });
    field.focus();
  }

  async function createChallenge() {
    if (from === null || to === null) return;
    setFormError(null);
    const refused = await write(`/api/v1/stages/${stageId}/challenges`, "POST", { challenger_id: from.entrant_id, opponent_id: to.entrant_id });
    setFormError(refused);
    if (refused !== null) return;
    setDraft(NO_DRAFT);
    setSheet(false);
  }

  /** Nothing in the queue has begun, and it names no `match_status`. */
  async function cancelChallenge(challenge: OpenChallenge | LadderQueueItem) {
    const begun = "match_status" in challenge && challenge.match_status !== "scheduled";
    const ok = await confirm({
      title: msg("ladder.cancel.title"),
      body: msg(begun ? "ladder.cancel.bodyStarted" : "ladder.cancel.body", pairOf(challenge)),
      confirmLabel: msg("ladder.cancel"),
      cancelLabel: msg("ladder.cancel.keep"),
      tone: "danger",
      size: "touch",
    });
    if (ok) await act(`${ladderUrl}/challenges/${challenge.fixture_id}/cancel`, "POST");
  }

  async function acceptFor(challenge: OpenChallenge | LadderQueueItem) {
    const ok = await confirm({
      title: msg("ladder.accept.title", { name: pairOf(challenge).opponent }),
      body: plurals("ladder.accept.body", view.settings.playDays),
      confirmLabel: msg("ladder.accept"),
      cancelLabel: msg("editor.cancel"),
      size: "touch",
    });
    if (ok) await act(`${ladderUrl}/challenges/${challenge.fixture_id}/accept`, "POST");
  }

  async function setAway({ entrant_id, name }: OrganiserLadderRung, away: boolean) {
    const hasOpen = view.challenges.some((c) => c.challenger.entrant_id === entrant_id || c.opponent.entrant_id === entrant_id);
    const ok =
      !(away && hasOpen) ||
      (await confirm({
        title: msg("ladder.away.title", { name }),
        body: msg("ladder.away.body"),
        confirmLabel: msg("ladder.act.away"),
        cancelLabel: msg("editor.cancel"),
        tone: "danger",
        size: "touch",
      }));
    if (ok) await act(`${ladderUrl}/away`, "POST", { entrant_id, away });
  }

  /** The Entrants tab's own Withdraw: the same dialog, the same write. */
  async function takeOff({ entrant_id, name }: OrganiserLadderRung) {
    const ok = await confirm({
      title: msg("confirm.withdrawEntrant.title", { name }),
      body: (
        <WithdrawalEffect
          read={() => apiV1<unknown>(`/api/v1/entrants/${entrant_id}/withdrawal-preview?as=withdrawn`)}
          t={msg as (key: string, vars?: Record<string, string | number>) => string}
          plural={plurals}
          removable={false}
        />
      ),
      confirmLabel: msg("confirm.withdrawEntrant.label"),
      cancelLabel: msg("editor.cancel"),
      tone: "danger",
      size: "touch",
    });
    if (ok) await act(`/api/v1/entrants/${entrant_id}/withdraw`, "POST", {});
  }

  /** The Entrants tab's own Reinstate: the same dialog, the same write. */
  async function putBack({ entrant_id, name }: OrganiserLadder["left"][number]) {
    const ok = await confirm({ ...reinstateQuestion(msg, name), cancelLabel: msg("editor.cancel"), size: "touch" });
    if (ok) await act(`/api/v1/entrants/${entrant_id}`, "PATCH", { status: "registered" });
  }

  async function move({ entrant_id }: OrganiserLadderRung, rung: number) {
    const refused = await write(`${ladderUrl}/place`, "POST", { entrant_id, rung });
    if (refused === null) setMoving(null);
    return refused;
  }

  function menuItems(r: OrganiserLadderRung): ActionMenuItem[] {
    const own = ownBlock(r);
    const noChallenge = r.reach.length === 0 ? msg("ladder.why.top") : own && challengeWhy(own, view, { challenger: r.entrant_id, opponent: "" }, speech);
    const leave: ActionMenuItem = { id: "leave", label: msg("ladder.act.leave"), hint: msg("ladder.act.leave.hint"), tone: "danger", disabled: busy, onSelect: () => takeOff(r) };
    if (!open) return [leave];
    return [
      {
        id: "challenge",
        label: msg("ladder.act.challenge"),
        hint: noChallenge ?? plurals("ladder.act.challenge.hint", view.settings.challengeRange),
        disabled: busy || noChallenge !== null,
        onSelect: () => openForm(r.entrant_id),
      },
      {
        id: "move",
        label: msg("ladder.act.move"),
        hint: r.place_blocked === null ? msg("ladder.act.move.hint") : placeWhy(r.place_blocked, speech),
        disabled: busy || r.place_blocked !== null,
        onSelect: () => setMoving(r.entrant_id),
      },
      r.away
        ? { id: "back", label: msg("ladder.act.back"), hint: msg("ladder.act.back.hint", { n: r.rung }), disabled: busy, onSelect: () => setAway(r, false) }
        : { id: "away", label: msg("ladder.act.away"), hint: msg("ladder.act.away.hint"), disabled: busy, onSelect: () => setAway(r, true) },
      leave,
    ];
  }

  function onTabKey(e: KeyboardEvent) {
    const next = { ArrowLeft: TABS[0], Home: TABS[0], ArrowRight: TABS[1], End: TABS[1] }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`ladder-tab-${next}-${stageId}`)?.focus();
  }

  // A challenge that waits for the organiser stands in the queue only.
  const queued = new Set(queue?.map((item) => item.fixture_id));
  const counts = { challenges: view.challenges.length, ladder: view.rungs.length };
  const tabName = { challenges: msg("ladder.tab.challenges"), ladder: msg("ladder.tab.ladder") };
  const panel = (name: Tab) => ({
    role: "tabpanel",
    id: `ladder-panel-${name}-${stageId}`,
    "aria-labelledby": `ladder-tab-${name}-${stageId}`,
    className: `min-w-0 space-y-4 ${tab === name ? "" : "max-lg:hidden"}`,
  });

  const mover = view.rungs.find((r) => r.entrant_id === moving);
  const form = <ChallengeForm id={formId} view={view} draft={draft} error={formError} speech={speech} onDraft={pick} onSubmit={() => void createChallenge()} />;
  const create = (
    <button type="submit" form={formId} data-testid="ladder-create-challenge" className="btn btn-primary min-h-11" disabled={busy || to === null}>
      {busy ? msg("ladder.saving") : msg("ladder.form.create")}
    </button>
  );

  const ladder = (
    <>
      {view.rungs.length === 0 ? (
        <p className="card p-4 text-sm text-slate-700">{msg("ladder.empty")}</p>
      ) : (
        <div className="card min-w-0 py-1">
          <RungList
            view={view}
            label={msg("ladder.tab.ladder")}
            menuOf={editable ? (r) => <ActionMenu label={msg("ladder.actions", { name: r.name })} testId={`ladder-menu-${r.rung}`} items={menuItems(r)} /> : undefined}
          />
        </div>
      )}
      {view.left.length > 0 && (
        <div className="min-w-0" data-testid="ladder-left">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">{msg("ladder.left.title")}</h3>
          <ul role="list" className="card divide-y divide-purple-50">
            {view.left.map((p) => (
              <li key={p.entrant_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-slate-700">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
                    <span className={`${CHIP_BASE} ${CHIP_STYLE.draft}`}>{msg(p.status === "disqualified" ? "entrants.status.disqualified" : "entrants.status.withdrawn")}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    {p.left_at === null ? msg("ladder.left.before") : msg("ladder.left.on", { date: dayOf(speech, p.left_at) })}
                    {editable && !view.started && ` ${msg("ladder.left.toSeed")}`}
                  </p>
                </div>
                {editable && (
                  <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={() => void putBack(p)}>
                    {msg(view.started ? "ladder.left.putBack" : "ladder.left.putBackToSeed")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  if (view.finished) {
    return (
      <>
        <p className="text-sm text-slate-600">{msg("ladder.finished")}</p>
        {ladder}
      </>
    );
  }
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 text-sm text-slate-600" data-testid="ladder-rules">
          {rules}
        </p>
        {editable && (
          <button
            type="button"
            data-testid="ladder-settings-toggle"
            aria-expanded={settingsOpen}
            aria-controls={settingsId}
            className="btn btn-ghost min-h-11"
            onClick={() => setSettingsOpen((open) => !open)}
          >
            <Settings2 aria-hidden className="h-4 w-4" />
            {msg("ladder.settings.title")}
          </button>
        )}
      </div>
      {editable && view.schedule_locked && (
        <p data-testid="ladder-schedule-locked" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {msg("ladder.scheduleLocked")}
        </p>
      )}
      <div ref={alert} className="scroll-mt-24 empty:hidden">
        {paywall ? (
          <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />
        ) : (
          error !== null && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )
        )}
      </div>
      {editable && settingsOpen && (
        <SettingsCard
          id={settingsId}
          settings={view.settings}
          locked={view.settings_locked}
          busy={busy}
          publicWords={publicWords}
          draws={draws}
          speech={speech}
          onSave={(changed) => write(`/api/v1/stages/${stageId}`, "PATCH", changed)}
        />
      )}
      <div role="tablist" aria-label={msg("ladder.tabs")} onKeyDown={onTabKey} className="flex rounded-lg bg-slate-100 p-1 lg:hidden">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`ladder-tab-${name}-${stageId}`}
            data-testid={`ladder-tab-${name}`}
            aria-selected={tab === name}
            aria-controls={`ladder-panel-${name}-${stageId}`}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
            className={`min-h-11 flex-1 rounded-md px-3 text-sm font-medium ${tab === name ? "bg-white text-purple-800 shadow-sm" : "text-slate-600"}`}
          >
            {tabName[name]} <span className="tabular-nums">{counts[name]}</span>
          </button>
        ))}
      </div>
      <div className="min-w-0 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)] lg:items-start lg:gap-6">
        <div {...panel("ladder")}>{ladder}</div>
        <div {...panel("challenges")}>
          {queue === null && (
            <p role="alert" className="card p-4 text-sm text-slate-700">
              {msg("ladder.queue.unreadable")}
            </p>
          )}
          {queue !== null && queue.length > 0 && (
            <section data-testid="ladder-queue" aria-labelledby={`ladder-queue-${stageId}`} className="min-w-0 space-y-3">
              <h3 id={`ladder-queue-${stageId}`} className="text-sm font-semibold text-slate-900">
                {msg("ladder.queue.title")} <span className="tabular-nums text-amber-800">{queue.length}</span>
              </h3>
              <DecisionQueue
                items={queue}
                rungs={view.rungs}
                matchHref={matchHref}
                speech={speech}
                busy={busy}
                onConfirm={editable ? ({ fixture_id, report }) => void act(`${ladderUrl}/challenges/${fixture_id}/confirm`, "POST", { score: report?.score }) : undefined}
                onAccept={editable ? (item) => void acceptFor(item) : undefined}
                onCancel={open ? (item) => void cancelChallenge(item) : undefined}
              />
            </section>
          )}
          {/* On a phone the way to the form. On a desktop the form is on the page, and this takes the organiser there past a long list. */}
          {open && enough && (
            <button
              type="button"
              data-testid="ladder-new-challenge"
              className={`btn btn-primary min-h-11 w-full ${view.challenges.length > 3 ? "" : "lg:hidden"}`}
              onClick={() => openForm()}
            >
              {msg("ladder.form.title")}
            </button>
          )}
          {open && !enough && <p className="text-sm text-slate-600">{msg("ladder.form.tooFew")}</p>}
          <h3 className="text-sm font-semibold text-slate-900">{msg("ladder.open.title")}</h3>
          <OpenChallenges
            challenges={view.challenges.filter((c) => !queued.has(c.fixture_id))}
            matchHref={matchHref}
            speech={speech}
            canScore={editable}
            busy={busy}
            onAccept={editable ? (c) => void acceptFor(c) : undefined}
            onCancel={open ? (c) => void cancelChallenge(c) : undefined}
          />
          {/* One form on the page: here from `lg`, or in the sheet while that is open. */}
          {open && enough && !sheet && (
            <div className="card min-w-0 space-y-4 p-4 max-lg:hidden">
              <h3 className="text-sm font-semibold text-slate-900">{msg("ladder.form.title")}</h3>
              {form}
              {create}
            </div>
          )}
        </div>
      </div>
      {open && sheet && (
        <Modal
          title={msg("ladder.form.title")}
          closeSize="lg"
          closeLabel={msg("editor.cancel")}
          onClose={() => setSheet(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost min-h-11" onClick={() => setSheet(false)}>
                {msg("editor.cancel")}
              </button>
              {create}
            </>
          }
        >
          {form}
        </Modal>
      )}
      {open && mover !== undefined && <MoveDialog view={view} mover={mover} busy={busy} speech={speech} onMove={(rung) => move(mover, rung)} onClose={() => setMoving(null)} />}
    </div>
  );
}
