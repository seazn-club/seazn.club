"use client";

// The Directory's Officials list: the pool that every division's schedule assigns from. Find an official and do what their row offers here,
// add one, or tick several to give them roles or invite them. Assigning somebody to a match is on the schedule's own Officials tab.
//
// `officials` is ONE page of the list, picked by the address (lib/officials-list.ts).
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { ActionMenu } from "@/components/ui/action-menu";
import Link from "@/components/ui/console-link";
import { ListHeader } from "@/components/v2/list-header";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { OfficialInviteDialog, OfficialMarksDialog, OfficialRolesDialog, useOfficialWrites } from "@/components/v2/official-dialogs";
import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { OfficialsFilterBar } from "@/components/v2/officials-filter-bar";
import { Chip, OfficialAvatar, OfficialRoles, RoleChipPicker } from "@/components/v2/officials-shared";
import { apiV1 } from "@/lib/client-v1";
import { fmtPublicDate } from "@/lib/format";
import { ALL_OFFICIAL_ROLES, usableOfficialRoles } from "@/lib/official-roles";
import { officialHref, officialsHref, type OfficialsQuery } from "@/lib/officials-list";
import { dateRangeInWords } from "@/lib/venue-dates";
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
  next: { matches: number; competition: string } | null;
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

/** The link that a row's name is. */
const nameId = (officialId: string) => `official-${officialId}`;

export function OfficialsDirectoryPanel({
  officials,
  canEdit,
  rolesMultiAllowed,
  rolesInUse,
  viewerPlan,
  today,
  list,
}: {
  officials: DirectoryOfficial[];
  canEdit: boolean;
  /** Whether one official may have several roles here (`officials.roles_multi`); without it, picking a second role swaps the first. */
  rolesMultiAllowed: boolean;
  /** Every role at least one of the organisation's officials has. */
  rolesInUse: string[];
  viewerPlan: ViewerPlan;
  /** YYYY-MM-DD, on the organisation's clock. */
  today: string;
  list: OfficialsListPosition;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  /** The name of the official just added, who is often on another page of the list. */
  const [added, setAdded] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [ticks, setTicks] = useState<readonly string[]>([]);
  const { busy, refusal, clear, write, saveRoles, remove } = useOfficialWrites(viewerPlan, () => setAdded(null));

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
    clear();
    setDialog(next);
  };
  /** A save on its way cannot be called back, and its refusal is said in the dialog: the dialog stays until it answers. */
  const close = () => {
    if (!busy) show(null);
  };
  const add = (display_name: string, role_keys: string[]) =>
    write(async () => {
      await apiV1("/api/v1/officials", { method: "POST", json: { display_name, role_keys } });
      setDialog(null);
      setAdded(display_name);
    });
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
          // The Official column gets what the others leave: at 768 enough for "Featherstonehaugh-" on one line. The others are as wide as their
          // longest usual word, and where there is more room, as their usual line.
          <table aria-label={msg("officials.heading")} className="table max-md:block md:table-fixed">
            <thead className={`bg-transparent ${canEdit ? "max-md:block" : "max-md:hidden"}`}>
              <tr className="max-md:block max-md:px-3">
                {canEdit && (
                  <th className="w-9 max-md:block max-md:w-auto max-md:p-0 md:max-lg:px-2 lg:w-11">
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
                <th className={`${HEAD} w-[6.625rem] lg:w-[16.5%]`}>{msg("officials.roles")}</th>
                <th className={`${HEAD} w-[4.25rem] lg:w-20`}>{msg("officials.list.col.limit")}</th>
                <th className={`${HEAD} w-[7.25rem] lg:w-44`}>{msg("officials.list.col.availability")}</th>
                <th className={`${HEAD} w-[6.25rem] lg:w-36 xl:w-44`}>{msg("officials.list.col.next")}</th>
                <th className={`${HEAD} w-[6.75rem] lg:w-36`}>{msg("officials.list.col.login")}</th>
                {canEdit && (
                  <th className={`${HEAD} w-11 lg:w-14`}>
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
                  page={officialHref(orgSlug, o.id, query)}
                  today={today}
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
          onClose={close}
        />
      )}
      {/* Here and not in the row: an official just invited can leave the list while their link is still being copied. */}
      {dialog?.ask === "invite" && (
        <OfficialInviteDialog
          official={dialog.official}
          email={dialog.official.email}
          onClose={() => show(null)}
          invitedFocusId={nameId(dialog.official.id)}
        />
      )}
      {dialog?.ask === "marks" && <OfficialMarksDialog official={dialog.official} viewerPlan={viewerPlan} onClose={() => show(null)} />}
      {dialog?.ask === "roles" && (
        <OfficialRolesDialog
          official={dialog.official}
          roles={dialog.official.role_keys}
          busy={busy}
          refusal={refusal}
          rolesMultiAllowed={rolesMultiAllowed}
          viewerPlan={viewerPlan}
          onSave={async (roles) => {
            if (await saveRoles(dialog.official.id, roles)) setDialog(null);
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

function NobodyListed({ orgSlug, query, nothingYet }: { orgSlug: string; query: OfficialsQuery; nothingYet: boolean }) {
  const msg = useMsg();
  const filtered = query.role !== "" || query.invited !== "" || query.free !== "";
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
          {filtered && clear("persons.clearFilters", { role: "", invited: "", free: "" })}
        </div>
      )}
    </div>
  );
}

function OfficialRow({
  official: o,
  page,
  today,
  ticked,
  busy,
  editor,
}: {
  official: DirectoryOfficial;
  /** The address of their own page. */
  page: string;
  today: string;
  ticked: boolean;
  busy: boolean;
  /** Null for a viewer, whose rows neither tick nor do anything. */
  editor: { tick: () => void; ask: (ask: Ask) => void; remove: () => Promise<void> } | null;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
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
          <span className="shrink-0 max-xl:hidden">
            <OfficialAvatar name={o.display_name} size="sm" />
          </span>
          {/* The table cuts a long email short, so the whole of it is the title: here, because the name's link lies over the email. */}
          <div title={(editor && o.email) || undefined} className="min-w-0 max-md:contents">
            {/* 44px to press. From `md` it is a 20px line of layout: the margin takes the padding back, and `relative` puts it over the email
                below, more of it below than above because the first row is cut off at the top. */}
            <Link
              id={nameId(o.id)}
              href={page}
              className="flex min-h-11 w-fit min-w-11 max-w-full rounded-md font-medium text-slate-800 hover:text-purple-700 hover:underline max-md:col-start-2 max-md:row-start-1 max-md:items-center md:relative md:-mb-3.5 md:-mt-2.5 md:pb-3.5 md:pt-2.5"
            >
              <span className="min-w-0">{o.display_name}</span>
            </Link>
            {/* Contact information, linked or not, for whoever manages the officials. */}
            {editor && o.email && (
              <p className="min-w-0 text-xs text-slate-500 max-md:col-start-2 max-md:-col-end-1 max-md:row-start-2 md:truncate">{o.email}</p>
            )}
          </div>
        </div>
      </td>
      <td className={`${LINE} max-md:row-start-3`}>
        <OfficialRoles roles={o.role_keys} teamRef={o.entrant_id !== null} />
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
          <Chip tone="amber">{msg("officials.list.blocked", { day: dateRangeInWords(o.blockedOn, o.blockedOn, today, locale) })}</Chip>
        ) : (
          <span className="text-slate-500">{msg("officials.list.notBlocked")}</span>
        )}
      </td>
      <td className={`${LINE} max-md:row-start-5 ${o.next ? "" : "max-md:hidden"}`}>
        {o.next ? (
          <Link
            href={page}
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
          <Chip tone="emerald">{msg("officials.linked")}</Chip>
        ) : o.invitedOn ? (
          <Chip tone="amber">
            {msg("officials.list.login.invited", { day: fmtPublicDate(locale, "UTC", `${o.invitedOn}T12:00:00Z`, { day: "numeric", month: "short" }) })}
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
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>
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
