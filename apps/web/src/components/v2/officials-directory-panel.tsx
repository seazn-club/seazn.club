"use client";

// The Directory's Officials list: the pool that every division's schedule assigns from. Find an official and do what their row offers here,
// add one, or tick several to give them roles or invite them. Assigning somebody to a match is on the schedule's own Officials tab.
//
// `officials` is ONE page of the list, picked by the address (lib/officials-list.ts).
import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { useConfirm } from "@/components/ui/confirm-provider";
import Link from "@/components/ui/console-link";
import { UpgradeGate } from "@/components/upgrade-gate";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { OfficialsBulkActions } from "@/components/v2/officials-bulk-actions";
import { OfficialsFilterBar } from "@/components/v2/officials-filter-bar";
import { OfficialAvatar, OfficialInviteForm, RoleChipPicker } from "@/components/v2/officials-shared";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { ALL_OFFICIAL_ROLES, usableOfficialRoles } from "@/lib/official-roles";
import { officialsHref, type OfficialsQuery } from "@/lib/officials-list";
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
  invite_pending: boolean;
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
  /** The organisation has no officials at all. */
  nothingYet: boolean;
}

type RowMode = "invite" | "roles" | "marks";

/** Under `sm` there are no columns: the tick, the name with the login beside it, then the roles and the limit below the name. One copy of
 *  every row at every width. A viewer's first column is empty, so the rest keep their places. */
const ROW = "max-sm:grid max-sm:items-start max-sm:px-3 max-sm:pb-3 max-sm:pt-1";
const CELL = "max-sm:block max-sm:min-w-0 max-sm:p-0 [overflow-wrap:anywhere]";
const NAME = "flex min-h-11 w-fit max-w-full items-center gap-2 text-left font-medium text-slate-800";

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
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The name of the official just added, who is often on another page of the list. */
  const [added, setAdded] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: RowMode | null } | null>(null);
  const [ticks, setTicks] = useState<readonly string[]>([]);

  // Ticks are for the results on screen: other results, no ticks, and coming back does not bring them back.
  const results = officials.map((o) => o.id).join();
  const [tickedOf, setTickedOf] = useState(results);
  if (tickedOf !== results) {
    setTickedOf(results);
    setTicks([]);
  }

  const { orgSlug, orgId, query, total, pages, nothingYet } = list;
  const address = officialsHref(orgSlug, query);
  const { listTop, onPaged } = usePageTurn(officials, address);
  const allTicked = officials.length > 0 && ticks.length === officials.length;
  const tick = (id: string) => setTicks(ticks.includes(id) ? ticks.filter((t) => t !== id) : [...ticks, id]);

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

  return (
    <div>
      <div className="space-y-4">
        {canEdit && (
          <button
            type="button"
            className={`btn min-h-11 ${adding ? "" : "btn-primary"}`}
            disabled={busy}
            aria-expanded={adding}
            onClick={() => {
              setAdding(!adding);
              setAdded(null);
            }}
          >
            {msg("officials.list.new")}
          </button>
        )}
        {canEdit && adding && (
          <AddOfficial
            busy={busy}
            rolesMultiAllowed={rolesMultiAllowed}
            viewerPlan={viewerPlan}
            onCancel={() => setAdding(false)}
            onAdd={(display_name, role_keys) =>
              write(async () => {
                await apiV1("/api/v1/officials", { method: "POST", json: { display_name, role_keys } });
                setAdding(false);
                setAdded(display_name);
              })
            }
          />
        )}

        {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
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
        {!nothingYet && <OfficialsFilterBar orgSlug={orgSlug} query={query} total={total} roles={rolesInUse} />}

        {/* `scroll-mt`: clear of the sticky top bar. */}
        <section ref={listTop} className="card scroll-mt-20 overflow-hidden">
          {total === 0 ? (
            <NobodyListed orgSlug={orgSlug} query={query} nothingYet={nothingYet} />
          ) : (
            <>
              {canEdit && (
                <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 pl-3 pr-4 text-sm text-slate-700">
                  <span className="grid h-11 w-8 shrink-0 place-items-center">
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
                  {msg("officials.list.tickPage")}
                </label>
              )}
              <table aria-label={msg("officials.heading")} className="table max-sm:block sm:table-fixed">
                <thead className="max-sm:hidden">
                  <tr>
                    {canEdit && (
                      <th className="w-14">
                        <span className="sr-only">{msg("officials.list.col.tick")}</span>
                      </th>
                    )}
                    <th className="w-[38%]">{msg("officials.list.col.official")}</th>
                    <th>{msg("officials.roles")}</th>
                    <th className="w-1/6">{msg("officials.list.col.limit")}</th>
                    <th className="w-1/6">{msg("officials.list.col.login")}</th>
                  </tr>
                </thead>
                {officials.map((o) => {
                  const opened = open?.id === o.id;
                  return (
                    // A body of its own, so that a row and what opens under it are one thing.
                    <tbody key={o.id} data-testid="official-row" className="max-sm:block">
                      <OfficialRow
                        official={o}
                        ticked={ticks.includes(o.id)}
                        opened={opened}
                        onTick={canEdit ? () => tick(o.id) : null}
                        onOpen={() => setOpen(opened ? null : { id: o.id, mode: null })}
                      />
                      {canEdit && opened && (
                        <tr className="border-t-0 max-sm:block max-sm:px-3 max-sm:pb-3">
                          <td colSpan={5} className="max-sm:block max-sm:p-0">
                            <OfficialActions
                              key={o.id}
                              official={o}
                              mode={open.mode}
                              busy={busy}
                              rolesMultiAllowed={rolesMultiAllowed}
                              viewerPlan={viewerPlan}
                              onMode={(mode) => setOpen({ id: o.id, mode })}
                              write={write}
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  );
                })}
              </table>
            </>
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
      </div>

      {/* Outside the list's card, whose corners cut off anything stuck to the window. */}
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
  ticked,
  opened,
  onTick,
  onOpen,
}: {
  official: DirectoryOfficial;
  ticked: boolean;
  opened: boolean;
  /** Null for a viewer, whose rows neither tick nor open. */
  onTick: (() => void) | null;
  onOpen: () => void;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const who = (
    <>
      <OfficialAvatar name={o.display_name} size="sm" />
      <span className="min-w-0">{o.display_name}</span>
    </>
  );
  return (
    <tr className={`${ROW} ${onTick ? "max-sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]" : "max-sm:grid-cols-[0_minmax(0,1fr)_auto]"}`}>
      {onTick && (
        <td className="max-sm:block max-sm:p-0">
          <label className="grid min-h-11 w-8 cursor-pointer place-items-center max-sm:w-10 max-sm:place-items-[center_start]">
            <input
              type="checkbox"
              className="h-5 w-5 accent-purple-600"
              aria-label={msg("officials.list.tick", { name: o.display_name })}
              checked={ticked}
              onChange={onTick}
            />
          </label>
        </td>
      )}
      <td className={`${CELL} max-sm:col-start-2 max-sm:row-start-1`}>
        {onTick ? (
          <button type="button" className={`${NAME} hover:text-purple-700 hover:underline`} aria-expanded={opened} onClick={onOpen}>
            {who}
            <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-slate-500 transition ${opened ? "rotate-180" : ""}`} />
          </button>
        ) : (
          <span className={NAME}>{who}</span>
        )}
        {onTick && o.email && <p className="pb-1 pl-8 text-xs text-slate-500">{o.email}</p>}
      </td>
      <td className={`${CELL} max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2`}>
        <span className="flex flex-wrap items-center gap-1">
          {o.role_keys.map((role) => (
            <Chip key={role} className="bg-slate-100 capitalize text-slate-600">
              {role.replace(/_/g, " ")}
            </Chip>
          ))}
          {o.entrant_id && <Chip className="bg-violet-50 text-violet-700">{msg("officials.teamRef")}</Chip>}
        </span>
      </td>
      <td className={o.max_per_day === null ? "max-sm:hidden" : `${CELL} max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-3 max-sm:pt-1`}>
        {o.max_per_day === null ? "—" : plural("officials.list.limit", o.max_per_day, { count: o.max_per_day.toLocaleString(locale) })}
      </td>
      <td className={`${CELL} max-sm:col-start-3 max-sm:row-start-1 max-sm:pl-2 max-sm:pt-3 ${o.claimed || o.invite_pending ? "" : "max-sm:hidden"}`}>
        {o.claimed ? (
          <Chip className="bg-lime-100 text-lime-800">{msg("officials.linked")}</Chip>
        ) : o.invite_pending ? (
          <Chip className="bg-amber-50 text-amber-800">{msg("officials.invited")}</Chip>
        ) : (
          <span className="text-slate-500">{msg("officials.list.filter.notInvited")}</span>
        )}
      </td>
    </tr>
  );
}

const Chip = ({ className, children }: { className: string; children: ReactNode }) => (
  <span className={`inline-block rounded px-1.5 py-0.5 text-xs ${className}`}>{children}</span>
);

/** What opens under an official's row: everything that is done to one official, and the form or the marks that one of them shows. */
function OfficialActions({
  official: o,
  mode,
  busy,
  rolesMultiAllowed,
  viewerPlan,
  onMode,
  write,
}: {
  official: DirectoryOfficial;
  mode: RowMode | null;
  busy: boolean;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onMode: (mode: RowMode | null) => void;
  write: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const msg = useMsg();
  const confirm = useConfirm();
  const [roles, setRoles] = useState<string[]>(o.role_keys);

  async function remove() {
    const sure = await confirm({
      title: msg("officials.deleteTitle", { name: o.display_name }),
      body: msg("officials.deleteBody"),
      confirmLabel: msg("officials.deleteLabel"),
      tone: "danger",
    });
    if (sure) await write(() => apiV1(`/api/v1/officials/${o.id}`, { method: "DELETE" }));
  }

  const saveRoles = () =>
    write(async () => {
      await apiV1(`/api/v1/officials/${o.id}`, { method: "PATCH", json: { role_keys: roles } });
      onMode(null);
    });

  const actions: [RowMode, string][] = [
    ...(o.claimed ? [] : [["invite", msg("officials.invite")] as [RowMode, string]]),
    ["roles", msg("officials.editRoles")],
    ["marks", msg("marks.summary.view")],
  ];
  return (
    <div className="space-y-3 rounded-lg bg-slate-50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(([which, label]) => (
          <button
            key={which}
            type="button"
            className="btn btn-ghost min-h-11"
            aria-pressed={mode === which}
            disabled={busy}
            onClick={() => {
              setRoles(o.role_keys);
              onMode(mode === which ? null : which);
            }}
          >
            {label}
          </button>
        ))}
        <button type="button" className="btn btn-danger ml-auto min-h-11" disabled={busy} onClick={remove}>
          {msg("officials.delete")}
        </button>
      </div>
      {mode === "marks" && <MarksSummaryBlock officialId={o.id} viewerPlan={viewerPlan} />}
      {mode === "invite" && <OfficialInviteForm officialId={o.id} initialEmail={o.email} onClose={() => onMode(null)} />}
      {mode === "roles" && (
        <div className="space-y-3">
          <RoleChipPicker
            value={roles}
            onChange={setRoles}
            suggestions={ALL_OFFICIAL_ROLES}
            multiAllowed={rolesMultiAllowed}
            viewerPlan={viewerPlan}
          />
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-primary min-h-11" disabled={busy || roles.length === 0} onClick={saveRoles}>
              {msg("officials.saveRoles")}
            </button>
            <button type="button" className="btn btn-ghost min-h-11" onClick={() => onMode(null)}>
              {msg("officials.cancel")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AddOfficial({
  busy,
  rolesMultiAllowed,
  viewerPlan,
  onAdd,
  onCancel,
}: {
  busy: boolean;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onAdd: (name: string, roles: string[]) => void;
  onCancel: () => void;
}) {
  const msg = useMsg();
  const [name, setName] = useState("");
  const [roles, setRoles] = useState<string[]>(["referee"]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (name.trim()) onAdd(name.trim(), roles);
  }
  return (
    <form className="card space-y-3 p-4" data-testid="official-add-form" onSubmit={submit}>
      <h2 className="text-sm font-semibold text-slate-900">{msg("officials.addTitle")}</h2>
      <div>
        <label className="label" htmlFor="off-add-name">
          {msg("officials.name")}
        </label>
        <input
          id="off-add-name"
          className="input h-11 w-full sm:max-w-xs"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          autoFocus
          required
        />
      </div>
      <RoleChipPicker value={roles} onChange={setRoles} suggestions={ALL_OFFICIAL_ROLES} multiAllowed={rolesMultiAllowed} viewerPlan={viewerPlan} />
      <div className="flex items-center gap-2">
        <button type="submit" className="btn btn-primary min-h-11" disabled={busy || !name.trim()}>
          {msg("officials.add")}
        </button>
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onCancel}>
          {msg("officials.cancel")}
        </button>
      </div>
    </form>
  );
}
