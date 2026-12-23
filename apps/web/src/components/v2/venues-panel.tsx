"use client";

// The Directory's list of venues. Everything about one venue is on its own page (components/v2/venue-page): a row says enough to pick
// it, and holds the actions for the venue as a whole.
import { useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { openTodayWords, weekLines } from "@/components/v2/venue-page/hours-words";
import { useVenueWrites, WriteNotice } from "@/components/v2/venue-page/use-venue-writes";
import { VenueMenu } from "@/components/v2/venue-page/venue-menu";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";
import { courtNamesInWords } from "@/lib/venue-hours";
import { visibleVenues, type VenueListRow } from "@/lib/venue-list";

export function VenuesPanel({
  venues,
  orgId,
  orgSlug,
  canEdit,
}: {
  venues: VenueListRow[];
  orgId: string;
  orgSlug: string;
  canEdit: boolean;
}) {
  const msg = useMsg();
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [archived, setArchived] = useState(params.get("archived") === "1");
  const [adding, setAdding] = useState(false);
  const { busy, notice, error, run } = useVenueWrites();

  const shown = visibleVenues(venues, query, archived);

  /** Keeps the list in the address, so that Back from a venue finds it as it was. */
  const show = (next: { query: string; archived: boolean }) => {
    setQuery(next.query);
    setArchived(next.archived);
    const q = new URLSearchParams();
    if (next.query.trim()) q.set("q", next.query.trim());
    if (next.archived) q.set("archived", "1");
    const search = q.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search && `?${search}`}`);
  };

  const add = (name: string, address: string) =>
    run(async () => {
      const venue = await apiV1<{ id: string }>(`/api/v1/orgs/${orgId}/venues`, { method: "POST", json: { name, address: address || null } });
      router.push(routes.directoryVenue(orgSlug, venue.id));
    });

  // With no venues there is nothing else to do here, so the form is open.
  const form = canEdit && (adding || venues.length === 0) && (
    <AddVenueForm
      busy={busy}
      onAdd={(name, address) => void add(name, address)}
      onCancel={venues.length > 0 ? () => setAdding(false) : undefined}
    />
  );

  return (
    <div className="space-y-4">
      {venues.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            data-testid="venues-filter"
            value={query}
            onChange={(e) => show({ query: e.target.value, archived })}
            aria-label={msg("venues.filter.label")}
            placeholder={msg("venues.filter.label")}
            className="input min-h-11 min-w-0 flex-1 basis-56"
          />
          {venues.some((v) => v.archived) && (
            <ToggleSwitch checked={archived} onChange={(next) => show({ query, archived: next })} testId="venues-show-archived">
              {msg("venues.showArchived")}
            </ToggleSwitch>
          )}
          {canEdit && !adding && (
            <button type="button" data-testid="venue-add" onClick={() => setAdding(true)} className="btn btn-primary min-h-11">
              {msg("venues.add.submit")}
            </button>
          )}
        </div>
      )}

      {venues.length > 0 && form}
      <WriteNotice notice={notice} error={error} />

      {shown.length > 0 ? (
        // From `md` every row takes its columns from the list, so a row with more actions than its neighbours still lines up with them.
        <ul className="card divide-y divide-slate-100 md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:gap-x-6">
          {shown.map((venue) => (
            <VenueRow
              key={venue.id}
              venue={venue}
              orgSlug={orgSlug}
              actions={canEdit && <VenueMenu venue={venue} orgId={orgId} busy={busy} run={run} />}
            />
          ))}
        </ul>
      ) : (
        <div className="card space-y-3 p-6 text-center">
          <p className="text-sm text-slate-500">
            {venues.length === 0
              ? msg("venues.empty")
              : query.trim()
                ? msg("venues.filter.empty", { q: query.trim() })
                : msg("venues.allArchived")}
          </p>
          {query.trim() && (
            <button
              type="button"
              data-testid="venues-filter-clear"
              onClick={() => show({ query: "", archived })}
              className="btn btn-ghost min-h-11"
            >
              {msg("venues.filter.clear")}
            </button>
          )}
        </div>
      )}

      {venues.length === 0 && form}
    </div>
  );
}

export function VenueRow({ venue, orgSlug, actions }: { venue: VenueListRow; orgSlug: string; actions: ReactNode }) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const courts = venue.courts.filter((c) => !c.archived).length;
  return (
    <li
      data-testid="venue-row"
      data-venue-id={venue.id}
      className={`relative flex items-start gap-2 p-3 transition-colors hover:bg-purple-50/40 sm:px-4 md:col-span-full md:grid md:grid-cols-subgrid md:gap-x-6 ${venue.archived ? "bg-slate-50" : ""}`}
    >
      <div className="grid min-w-0 flex-1 gap-x-6 gap-y-1 py-1 md:col-span-3 md:grid-cols-subgrid">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            {/* The link covers the row: its actions sit above it. */}
            <Link
              href={routes.directoryVenue(orgSlug, venue.id)}
              className="min-w-0 break-words font-semibold text-slate-900 after:absolute after:inset-0 hover:text-purple-700"
            >
              {venue.name}
            </Link>
            {venue.archived && <span className="badge bg-slate-200 text-slate-700">{msg("venues.venue.archived")}</span>}
          </p>
          {venue.address && <p className="break-words text-sm text-slate-500">{venue.address}</p>}
        </div>
        <div className="text-sm text-slate-700">
          <p>{courts > 0 ? plural("venues.header.courts", courts) : msg("venues.header.noCourts")}</p>
          {courts > 0 && <p className="tabular-nums">{openTodayWords(venue.openToday, msg, locale)}</p>}
        </div>
        {courts > 0 && (
          <div className="min-w-0 text-sm text-slate-500">
            {weekLines(venue.hours, msg, locale).map((line) => (
              <p key={line} className="tabular-nums">{line}</p>
            ))}
            {venue.ownHours > 0 && <p>{plural("venues.hours.own", venue.ownHours)}</p>}
          </div>
        )}
        {(venue.closuresThisWeek > 0 || (venue.hours.length > 0 && venue.noHours.length > 0)) && (
          <p className="flex flex-wrap gap-2 pt-1 md:col-span-3">
            {venue.closuresThisWeek > 0 && (
              <span className="rounded-md bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
                {plural("venues.week.closures", venue.closuresThisWeek)}
              </span>
            )}
            {/* With no hours anywhere the line above has said so already. */}
            {venue.hours.length > 0 && venue.noHours.length > 0 && (
              <span className="rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800">
                {msg("venues.hours.noneFor", { names: courtNamesInWords(venue.noHours, locale) })}
              </span>
            )}
          </p>
        )}
      </div>
      <div className="relative flex shrink-0 items-center gap-1 md:justify-self-end">{actions}</div>
    </li>
  );
}

export function AddVenueForm({
  busy,
  onAdd,
  onCancel,
}: {
  busy: boolean;
  onAdd: (name: string, address: string) => void;
  /** Left out where there is nothing to go back to: the first venue. */
  onCancel?: () => void;
}) {
  const msg = useMsg();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  return (
    <form
      data-testid="venue-add-form"
      className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAdd(name.trim(), address.trim());
      }}
    >
      <label className="block">
        <span className="label">{msg("venues.add.name")}</span>
        <input
          required
          autoFocus={!!onCancel}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={msg("venues.add.namePlaceholder")}
          className="input min-h-11"
        />
      </label>
      <label className="block">
        <span className="label">{msg("venues.add.address")}</span>
        <input value={address} onChange={(e) => setAddress(e.target.value)} className="input min-h-11" />
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary min-h-11">
          {busy ? msg("venues.add.submitting") : msg("venues.add.submit")}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="btn btn-ghost min-h-11">
            {msg("confirm.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
