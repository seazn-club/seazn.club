"use client";

// A venue's name and today in a line, with what can be done to the venue as a whole.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { useVenueWrites, WriteNotice } from "@/components/v2/venue-page/use-venue-writes";
import { VenueMenu } from "@/components/v2/venue-page/venue-menu";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";

export function VenueHeader({
  venue,
  orgId,
  orgSlug,
  canEdit,
  facts,
  compact,
}: {
  venue: { id: string; name: string; address: string | null; archived: boolean };
  orgId: string;
  orgSlug: string;
  canEdit: boolean;
  /** Short facts about the venue today, already in words. */
  facts: string[];
  /** A phone shows the name alone, above a tab that is a form. */
  compact: boolean;
}) {
  const msg = useMsg();
  const router = useRouter();
  const { busy, notice, error, run } = useVenueWrites();
  const [editing, setEditing] = useState(false);
  // Archived while its form was open: the form goes, and stays gone after a restore.
  if (venue.archived && editing) setEditing(false);
  const wide = compact ? "max-md:hidden" : "";

  return (
    <div className="space-y-3 p-4 sm:p-5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="page-title min-w-0 break-words">{venue.name}</h1>
            {venue.archived && <span className="badge bg-slate-200 text-slate-700">{msg("venues.venue.archived")}</span>}
          </div>
          {venue.address && <p className={`break-words text-sm text-slate-500 ${wide}`}>{venue.address}</p>}
          <ul className={`flex flex-wrap gap-x-5 gap-y-1 pt-1 text-sm font-medium text-slate-800 tabular-nums ${wide}`}>
            {facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        </div>
        {canEdit && (
          <div className="flex shrink-0 items-center gap-1">
            <VenueMenu
              venue={venue}
              orgId={orgId}
              busy={busy}
              run={run}
              onEdit={() => setEditing(true)}
              // `replace`: Back must not bring back the page of a venue that is gone.
              onDeleted={() => router.replace(routes.orgDirectory(orgSlug, "venues"))}
            />
          </div>
        )}
      </div>
      {canEdit && !venue.archived && !editing && (
        <div className={`flex flex-wrap gap-2 ${wide}`}>
          <Link href={routes.directoryVenue(orgSlug, venue.id, "closures")} className="btn btn-primary min-h-11">
            {msg("venues.page.closeCourts")}
          </Link>
          <Link href={routes.directoryVenue(orgSlug, venue.id, "hours")} className="btn btn-ghost min-h-11">
            {msg("venues.page.editHours")}
          </Link>
        </div>
      )}
      {editing && (
        <EditVenueForm
          venue={venue}
          busy={busy}
          onSave={async (json) => {
            const saved = await run(
              () => apiV1(`/api/v1/orgs/${orgId}/venues/${venue.id}`, { method: "PATCH", json }),
              msg("venues.notice.venueUpdated"),
            );
            if (saved) setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      {venue.archived && <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">{msg("venues.page.archivedNote")}</p>}
      <WriteNotice notice={notice} error={error} />
    </div>
  );
}

function EditVenueForm({
  venue,
  busy,
  onSave,
  onCancel,
}: {
  venue: { name: string; address: string | null };
  busy: boolean;
  onSave: (venue: { name: string; address: string | null }) => Promise<void>;
  onCancel: () => void;
}) {
  const msg = useMsg();
  const [name, setName] = useState(venue.name);
  const [address, setAddress] = useState(venue.address ?? "");
  return (
    <form
      className="grid gap-3 rounded-lg bg-purple-50/60 p-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void onSave({ name: name.trim(), address: address.trim() || null });
      }}
    >
      <label className="block">
        <span className="label">{msg("venues.add.name")}</span>
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} className="input min-h-11" />
      </label>
      <label className="block">
        <span className="label">{msg("venues.add.address")}</span>
        <input value={address} onChange={(e) => setAddress(e.target.value)} className="input min-h-11" />
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary min-h-11">
          {msg("venues.venue.save")}
        </button>
        <button type="button" onClick={onCancel} className="btn btn-ghost min-h-11">
          {msg("confirm.cancel")}
        </button>
      </div>
    </form>
  );
}
