"use client";

// The Directory's Officials list: the pool that every division's schedule assigns from. Find an official and do what their row offers here,
// add one, or tick several to give them roles or invite them. Assigning somebody to a match is on the schedule's own Officials tab.
//
// `officials` is ONE page of the list, picked by the address (lib/officials-list.ts).
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { ActionMenu } from "@/components/ui/action-menu";
import { useConfirm } from "@/components/ui/confirm-provider";
import Link from "@/components/ui/console-link";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ListHeader } from "@/components/v2/list-header";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { OfficialsFilterBar } from "@/components/v2/officials-filter-bar";
import { OfficialAvatar, OfficialInviteForm, RoleChipPicker } from "@/components/v2/officials-shared";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { fmtPublicDate } from "@/lib/format";
import { ALL_OFFICIAL_ROLES, usableOfficialRoles } from "@/lib/official-roles";
import { officialsHref, type OfficialsQuery } from "@/lib/officials-list";
import { routes } from "@/lib/routes";
import type { ViewerPlan } from "@/lib/viewer-plan";

export interface DirectoryOfficial {
  id: string;
  display_name: string;
  role_keys: string[];
  entrant_id: string | null;
  /** Contact information, for whoever manages the officials: a viewer's page neither gets it nor shows it. */
  email: string | null;
  max_per_day: number | null;
  claimed: boolean;
  /** The next day they blocked, YYYY-MM-DD. */
  blockedOn: string | null;
  /** The day their open invite was sent; null when none is open. */
  invitedOn: string | null;
  next: { matches: number; competition: string; competitionSlug: string; divisionSlug: string } | null;
}

/** Where the rows sit in the whole list. */
export interface OfficialsListPosition {
  orgSlug: string;
  orgId: string;
  /** The search and the filters in force, and the page on screen (inside 1..`pages`). */
  query: OfficialsQuery;
  /** Everyone who matches, on every page. */
  total: number;
  pages: number;
  /** How many of the organisation's officials have neither a login nor an open invite, whatever the list is filtered by. */
  notInvited: number;
  /** The organisation has no officials at all. */
  nothingYet: boolean;
}

type Ask = "invite" | "roles" | "marks";
type Dialog = { ask: "add" } | { ask: Ask; official: DirectoryOfficial };

/** Under `md` there are no columns: the tick, the name with Invite and the menu beside it, then the email, the roles and what else there is to
 *  say, a line each. One copy of every row at every width. A viewer's first column is empty, so the rest keep their places. */
const ROW = "max-md:grid max-md:items-center max-md:px-3 max-md:py-2";
const CELL = "max-md:block max-md:min-w-0 max-md:p-0 md:max-lg:px-2 [overflow-wrap:anywhere]";
const LINE = `${CELL} max-md:col-start-2 max-md:-col-end-1 max-md:pt-1`;
const HEAD = "max-md:hidden md:max-lg:px-2";

export function OfficialsDirectoryPanel({
  officials,
  canEdit,
  rolesMultiAllowed,
  rolesInUse,
  viewerPlan,
  list,
}: {
  officials: DirectoryOfficial[];
  canEdit: boolean;
  /** Whether one official may have several roles here (`officials.roles_multi`); without it, picking a second role swaps the first. */
  rolesMultiAllowed: boolean;
  /** Every role at least one of the organisation's officials has. */
  rolesInUse: string[];
  viewerPlan: ViewerPlan;
  list: OfficialsListPosition;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The name of the official just added, who is often on another page of the list. */
  const [added, setAdded] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [ticks, setTicks] = useState<readonly string[]>([]);

  // Ticks are for the results on screen: other results, no ticks, and coming back does not bring them back.
  const results = officials.map((o) => o.id).join();
  const [tickedOf, setTickedOf] = useState(results);
  if (tickedOf !== results) {
    setTickedOf(results);
    setTicks([]);
  }

  const { orgSlug, orgId, query, total, pages, notInvited, nothingYet } = list;
  const address = officialsHref(orgSlug, query);
  const { listTop, onPaged } = usePageTurn(officials, address);
  const allTicked = officials.length > 0 && ticks.length === officials.length;
  const tick = (id: string) => setTicks(ticks.includes(id) ? ticks.filter((t) => t !== id) : [...ticks, id]);

  const show = (next: Dialog | null) => {
    setError(null);
    setPaywall(null);
    setDialog(next);
  };

  /** One write at a time. A plan limit shows the way to a bigger plan, any other refusal the server's own words. */
  async function write(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setPaywall(null);
    setAdded(null);
    try {
      await work();
      router.refresh();
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") setPaywall(String(err.extra.feature_key ?? ""));
      else setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(false);
    }
  }

  const add = (display_name: string, role_keys: string[]) =>
    write(async () => {
      await apiV1("/api/v1/officials", { method: "POST", json: { display_name, role_keys } });
      setDialog(null);
      setAdded(display_name);
    });

  const saveRoles = (id: string, role_keys: string[]) =>
    write(async () => {
      await apiV1(`/api/v1/officials/${id}`, { method: "PATCH", json: { role_keys } });
      setDialog(null);
    });

  async function remove(o: DirectoryOfficial) {
    const sure = await confirm({
      title: msg("officials.deleteTitle", { name: o.display_name }),
      body: msg("officials.deleteBody"),
      confirmLabel: msg("officials.deleteLabel"),
      tone: "danger",
    });
    if (sure) await write(() => apiV1(`/api/v1/officials/${o.id}`, { method: "DELETE" }));
  }

  // Where it is read: in the dialog that asked, or above the list.
  const refusal = (paywall || error) && (
    <div role="alert">
      {paywall ? (
        <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />
      ) : (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 [overflow-wrap:anywhere]">{error}</p>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      <ListHeader
        title={msg("officials.heading")}
        count={plural("officials.list.count", total, { count: total.toLocaleString(locale) })}
        actions={canEdit ? [{ label: msg("officials.add"), testId: "official-add", disabled: busy, onSelect: () => show({ ask: "add" }) }] : []}
      />

      {!dialog && refusal}
      {added && (
        <p
          role="status"
          data-testid="official-added"
          className="flex flex-wrap items-center gap-x-3 rounded-md bg-emerald-50 px-3 text-sm text-emerald-800"
        >
          <span className="min-w-0 py-2 [overflow-wrap:anywhere]">{msg("officials.list.added", { name: added })}</span>
          <Link
            href={officialsHref(orgSlug, { q: added })}
            scroll={false}
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
          >
            {msg("officials.list.added.open")}
          </Link>
        </p>
      )}

      {/* Nobody at all: there is nobody to search. */}
      {!nothingYet && <OfficialsFilterBar orgSlug={orgSlug} query={query} notInvited={notInvited} roles={rolesInUse} />}

      {/* From `md` it is a bar above the table. On a phone it is the last thing here, stuck to the bottom of the window until the list ends. */}
      {canEdit && (
        <OfficialsBulkActions
          orgId={orgId}
          view={address}
          ticked={officials.filter((o) => ticks.includes(o.id)).map((o) => ({ id: o.id, name: o.display_name }))}
          roles={usableOfficialRoles(rolesInUse)}
          rolesMultiAllowed={rolesMultiAllowed}
          viewerPlan={viewerPlan}
          onClear={() => setTicks([])}
        />
      )}

      {/* `scroll-mt`: clear of the sticky top bar. Not `overflow-hidden`, which would cut off the last rows' menus. */}
      <section ref={listTop} className="card scroll-mt-20 pb-1">
        {total === 0 ? (
          <NobodyListed orgSlug={orgSlug} query={query} nothingYet={nothingYet} />
        ) : (
          <table aria-label={msg("officials.heading")} className="table max-md:block md:table-fixed">
            <thead className={`bg-transparent ${canEdit ? "max-md:block" : "max-md:hidden"}`}>
              <tr className="max-md:block max-md:px-3">
                {canEdit && (
                  <th className="w-10 max-md:block max-md:w-auto max-md:p-0 md:max-lg:px-2 lg:w-14">
                    <label className="flex min-h-11 w-fit cursor-pointer items-center text-sm font-normal normal-case tracking-normal text-slate-700">
                      <span className="grid w-11 shrink-0 place-items-center max-md:place-items-start md:w-5">
                        <input
                          type="checkbox"
                          data-testid="tick-page"
                          className="h-5 w-5 accent-purple-600"
                          checked={allTicked}
                          ref={(box) => {
                            if (box) box.indeterminate = ticks.length > 0 && !allTicked;
                          }}
                          onChange={() => setTicks(allTicked ? [] : officials.map((o) => o.id))}
                        />
                      </span>
                      <span className="md:sr-only">{msg("officials.list.tickPage")}</span>
                    </label>
                  </th>
                )}
                <th className={HEAD}>{msg("officials.list.col.official")}</th>
                <th className={HEAD}>{msg("officials.roles")}</th>
                <th className={`${HEAD} w-[4.25rem] lg:w-20`}>{msg("officials.list.col.limit")}</th>
                <th className={`${HEAD} w-[7.75rem] lg:w-44`}>{msg("officials.list.col.availability")}</th>
                <th className={`${HEAD} w-[7.75rem] lg:w-52`}>{msg("officials.list.col.next")}</th>
                <th className={`${HEAD} w-28 lg:w-36`}>{msg("officials.list.col.login")}</th>
                {canEdit && (
                  <th className={`${HEAD} w-12 lg:w-16`}>
                    <span className="sr-only">{msg("officials.list.col.actions")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="max-md:block">
              {officials.map((o) => (
                <OfficialRow
                  key={o.id}
                  official={o}
                  orgSlug={orgSlug}
                  ticked={ticks.includes(o.id)}
                  busy={busy}
                  editor={canEdit ? { tick: () => tick(o.id), ask: (ask) => show({ ask, official: o }), remove: () => remove(o) } : null}
                />
              ))}
            </tbody>
          </table>
        )}
        <ListPager
          label={msg("officials.list.pager")}
          page={query.page}
          per={query.per}
          total={total}
          pages={pages}
          hrefOf={(page, per) => officialsHref(orgSlug, { ...query, page, per })}
          onPaged={onPaged}
        />
      </section>

      {dialog?.ask === "add" && (
        <AddOfficial
          busy={busy}
          refusal={refusal}
          rolesMultiAllowed={rolesMultiAllowed}
          viewerPlan={viewerPlan}
          onAdd={add}
          onClose={() => show(null)}
        />
      )}
      {/* Here and not in the row: an official just invited can leave the list while their link is still being copied. */}
      {dialog && dialog.ask !== "add" && (
        <OfficialDialog
          key={`${dialog.ask}-${dialog.official.id}`}
          ask={dialog.ask}
          official={dialog.official}
          busy={busy}
          refusal={refusal}
          rolesMultiAllowed={rolesMultiAllowed}
          viewerPlan={viewerPlan}
          onSaveRoles={(roles) => saveRoles(dialog.official.id, roles)}
          onClose={() => show(null)}
        />
      )}
    </div>
  );
}

function NobodyListed({ orgSlug, query, nothingYet }: { orgSlug: string; query: OfficialsQuery; nothingYet: boolean }) {
  const msg = useMsg();
  const filtered = query.role !== "" || query.notInvited || query.free !== "";
  const clear = (label: "persons.clearSearch" | "persons.clearFilters", part: Partial<OfficialsQuery>) => (
    <Link href={officialsHref(orgSlug, { ...query, page: 1, ...part })} scroll={false} className="btn btn-ghost min-h-11">
      {msg(label)}
    </Link>
  );
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center" data-testid="officials-none">
      <p className="max-w-full break-words text-sm text-slate-500">
        {nothingYet
          ? msg("officials.list.none")
          : msg(`officials.list.noMatch.${query.q === "" ? "filters" : filtered ? "both" : "search"}`, { q: query.q })}
      </p>
      {!nothingYet && (
        <div className="flex flex-wrap justify-center gap-2">
          {query.q !== "" && clear("persons.clearSearch", { q: "" })}
          {filtered && clear("persons.clearFilters", { role: "", notInvited: false, free: "" })}
        </div>
      )}
    </div>
  );
}

function OfficialRow({
  official: o,
  orgSlug,
  ticked,
  busy,
  editor,
}: {
  official: DirectoryOfficial;
  orgSlug: string;
  ticked: boolean;
  busy: boolean;
  /** Null for a viewer, whose rows neither tick nor do anything. */
  editor: { tick: () => void; ask: (ask: Ask) => void; remove: () => Promise<void> } | null;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  /** A day of the calendar, which is the same day whatever the reader's clock says. */
  const day = (ymd: string, options?: Intl.DateTimeFormatOptions) => fmtPublicDate(locale, "UTC", `${ymd}T12:00:00Z`, options);
  const limit = o.max_per_day?.toLocaleString(locale) ?? null;
  // The row's own button; everybody else who can be invited has it in the menu.
  const inviteHere = editor !== null && !o.claimed && o.invitedOn === null && o.email !== null;
  return (
    <tr
      data-testid="official-row"
      className={`${ROW} ${editor ? "max-md:grid-cols-[2.75rem_minmax(0,1fr)_auto_auto]" : "max-md:grid-cols-[0_minmax(0,1fr)_auto_auto]"} ${
        ticked ? "bg-purple-50 shadow-[inset_3px_0_0_var(--color-purple-600)]" : "bg-transparent"
      }`}
    >
      {editor && (
        <td className="max-md:block max-md:p-0 md:max-lg:px-2">
          <label className="grid min-h-11 w-11 cursor-pointer place-items-center max-md:place-items-[center_start] md:w-5">
            <input
              type="checkbox"
              className="h-5 w-5 accent-purple-600"
              aria-label={msg("officials.list.tick", { name: o.display_name })}
              checked={ticked}
              onChange={editor.tick}
            />
          </label>
        </td>
      )}
      {/* On a phone the email has a line of its own, the width of the row: beside the buttons it would break into several. */}
      <td className="[overflow-wrap:anywhere] max-md:contents md:max-lg:px-2">
        <div className="flex items-center gap-2 max-md:contents">
          <span className="shrink-0 max-lg:hidden">
            <OfficialAvatar name={o.display_name} size="sm" />
          </span>
          <div className="min-w-0 max-md:contents">
            <p className="min-w-0 font-medium text-slate-800 max-md:col-start-2 max-md:row-start-1">{o.display_name}</p>
            {/* Contact information, linked or not, for whoever manages the officials. */}
            {editor && o.email && (
              <p className="min-w-0 text-xs text-slate-500 max-md:col-start-2 max-md:-col-end-1 max-md:row-start-2">{o.email}</p>
            )}
          </div>
        </div>
      </td>
      <td className={`${LINE} max-md:row-start-3`}>
        <span className="flex flex-wrap items-center gap-1">
          {o.role_keys.map((role) => (
            <Chip key={role} className="border-purple-200 bg-purple-50 capitalize text-purple-700">
              {role.replace(/_/g, " ")}
            </Chip>
          ))}
          {o.entrant_id && <Chip className="border-slate-200 bg-white text-slate-600">{msg("officials.teamRef")}</Chip>}
        </span>
      </td>
      {/* On a phone a row says the one that matters more: the day they cannot come, otherwise how many matches they take. */}
      <td className={`${LINE} max-md:row-start-4 ${limit === null || o.blockedOn ? "max-md:hidden" : ""}`}>
        {limit === null ? (
          <span className="text-slate-500">{msg("officials.list.noLimit")}</span>
        ) : (
          <>
            <span className="md:hidden">{msg("officials.list.limit", { count: limit })}</span>
            <span className="tabular-nums max-md:hidden">{limit}</span>
          </>
        )}
      </td>
      <td className={`${LINE} max-md:row-start-4 ${o.blockedOn ? "" : "max-md:hidden"}`}>
        {o.blockedOn ? (
          <Chip className="border-amber-200 bg-amber-50 text-amber-800">{msg("officials.list.blocked", { day: day(o.blockedOn) })}</Chip>
        ) : (
          <span className="text-slate-500">{msg("officials.list.notBlocked")}</span>
        )}
      </td>
      <td className={`${LINE} max-md:row-start-5 ${o.next ? "" : "max-md:hidden"}`}>
        {o.next ? (
          <Link
            href={routes.divisionSchedule(orgSlug, o.next.competitionSlug, o.next.divisionSlug)}
            className="text-purple-700 underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
          >
            {plural("officials.list.next", o.next.matches, { count: o.next.matches.toLocaleString(locale), competition: o.next.competition })}
          </Link>
        ) : (
          <span className="text-slate-500">{msg("officials.list.next.none")}</span>
        )}
      </td>
      <td className={inviteHere ? `${CELL} max-md:col-start-3 max-md:row-start-1 max-md:pl-2` : `${LINE} max-md:row-start-6`}>
        {inviteHere ? (
          <button type="button" className="btn btn-ghost min-h-11 md:max-lg:px-2" disabled={busy} onClick={() => editor.ask("invite")}>
            {msg("officials.invite")}
          </button>
        ) : o.claimed ? (
          <Chip className="border-emerald-200 bg-emerald-50 text-emerald-800">{msg("officials.linked")}</Chip>
        ) : o.invitedOn ? (
          <Chip className="border-amber-200 bg-amber-50 text-amber-800">
            {msg("officials.list.login.invited", { day: day(o.invitedOn, { day: "numeric", month: "short" }) })}
          </Chip>
        ) : (
          // Only an editor's page knows whether an email is saved.
          <span className="text-slate-500">{msg(editor ? "officials.list.login.noEmail" : "officials.list.filter.notInvited")}</span>
        )}
      </td>
      {editor && (
        <td className="max-md:col-start-4 max-md:row-start-1 max-md:block max-md:p-0 md:px-0">
          <ActionMenu
            testId="official-menu"
            label={msg("venues.menu.actionsFor", { name: o.display_name })}
            items={[
              ...(o.claimed || inviteHere ? [] : [{ id: "invite", label: msg("officials.invite"), onSelect: () => editor.ask("invite") }]),
              { id: "roles", label: msg("officials.editRoles"), onSelect: () => editor.ask("roles") },
              { id: "marks", label: msg("marks.summary.view"), onSelect: () => editor.ask("marks") },
              { id: "delete", label: msg("officials.delete"), onSelect: editor.remove, tone: "danger", disabled: busy },
            ]}
          />
        </td>
      )}
    </tr>
  );
}

const Chip = ({ className, children }: { className: string; children: ReactNode }) => (
  <span className={`inline-block rounded-full border px-2 py-0.5 text-xs ${className}`}>{children}</span>
);

/** One official's invite, roles or marks. */
function OfficialDialog({
  ask,
  official: o,
  busy,
  refusal,
  rolesMultiAllowed,
  viewerPlan,
  onSaveRoles,
  onClose,
}: {
  ask: Ask;
  official: DirectoryOfficial;
  busy: boolean;
  refusal: ReactNode;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onSaveRoles: (roles: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const msg = useMsg();
  const [roles, setRoles] = useState<string[]>(o.role_keys);
  return (
    <Modal
      title={msg(`officials.list.${ask}.title`, { name: o.display_name })}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={onClose}
      footer={
        ask === "roles" && (
          <>
            <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>
              {msg("officials.cancel")}
            </button>
            <button type="button" className="btn btn-primary min-h-11" disabled={busy || roles.length === 0} onClick={() => onSaveRoles(roles)}>
              {msg("officials.saveRoles")}
            </button>
          </>
        )
      }
    >
      <div className="space-y-3" data-testid={`official-${ask}`}>
        {ask === "marks" && <MarksSummaryBlock officialId={o.id} viewerPlan={viewerPlan} />}
        {ask === "invite" && <OfficialInviteForm officialId={o.id} initialEmail={o.email} onClose={onClose} />}
        {ask === "roles" && (
          <RoleChipPicker value={roles} onChange={setRoles} suggestions={ALL_OFFICIAL_ROLES} multiAllowed={rolesMultiAllowed} viewerPlan={viewerPlan} />
        )}
        {refusal}
      </div>
    </Modal>
  );
}

function AddOfficial({
  busy,
  refusal,
  rolesMultiAllowed,
  viewerPlan,
  onAdd,
  onClose,
}: {
  busy: boolean;
  refusal: ReactNode;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onAdd: (name: string, roles: string[]) => void;
  onClose: () => void;
}) {
  const msg = useMsg();
  const formId = useId();
  const [name, setName] = useState("");
  const [roles, setRoles] = useState<string[]>(["referee"]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (name.trim()) onAdd(name.trim(), roles);
  }
  return (
    <Modal
      title={msg("officials.addTitle")}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>
            {msg("officials.cancel")}
          </button>
          <button type="submit" form={formId} className="btn btn-primary min-h-11" disabled={busy || !name.trim()}>
            {msg("officials.add")}
          </button>
        </>
      }
    >
      <form id={formId} className="space-y-3" data-testid="official-add-form" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="off-add-name">
            {msg("officials.name")}
          </label>
          <input
            id="off-add-name"
            className="input h-11 w-full"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            autoFocus
            required
          />
        </div>
        <RoleChipPicker value={roles} onChange={setRoles} suggestions={ALL_OFFICIAL_ROLES} multiAllowed={rolesMultiAllowed} viewerPlan={viewerPlan} />
        {refusal}
      </form>
    </Modal>
  );
}
