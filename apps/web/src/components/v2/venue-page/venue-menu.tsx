"use client";

// What can be done to a whole venue, from its row in the list and from its own page.
import { useMsg } from "@/components/i18n/dict-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { useConfirm } from "@/components/ui/confirm-provider";
import type { RunWrite } from "@/components/v2/venue-page/use-venue-writes";
import { apiV1 } from "@/lib/client-v1";

export function VenueMenu({
  venue,
  orgId,
  busy,
  run,
  onEdit,
  onDeleted,
}: {
  venue: { id: string; name: string; archived: boolean };
  orgId: string;
  busy: boolean;
  run: RunWrite;
  onEdit?: () => void;
  onDeleted?: () => void;
}) {
  const msg = useMsg();
  const confirm = useConfirm();

  const archive = async () => {
    const ok = await confirm({
      title: msg("venues.venue.confirmArchive.title"),
      body: msg("venues.venue.confirmArchive.body"),
      confirmLabel: msg("venues.venue.confirmArchive.confirm"),
      size: "touch",
    });
    if (ok) await run(() => apiV1(`/api/v1/orgs/${orgId}/venues/${venue.id}/archive`, { method: "POST" }), msg("venues.notice.venueArchived"));
  };
  const remove = async () => {
    const ok = await confirm({
      title: msg("venues.venue.confirmDelete.title"),
      body: msg("venues.venue.confirmDelete.body"),
      confirmLabel: msg("venues.venue.confirmDelete.confirm"),
      tone: "danger",
      size: "touch",
    });
    if (ok && (await run(() => apiV1(`/api/v1/orgs/${orgId}/venues/${venue.id}`, { method: "DELETE" }), msg("venues.notice.venueDeleted")))) onDeleted?.();
  };

  return (
    <>
      {venue.archived && (
        <button
          type="button"
          data-testid="venue-restore"
          disabled={busy}
          onClick={() => void run(() => apiV1(`/api/v1/orgs/${orgId}/venues/${venue.id}/archive`, { method: "DELETE" }), msg("venues.notice.venueUnarchived"))}
          className="btn btn-ghost min-h-11 px-3 py-1.5 text-xs"
        >
          {msg("venues.venue.unarchive")}
        </button>
      )}
      <ActionMenu
        label={msg("venues.menu.actionsFor", { name: venue.name })}
        testId="venue-menu"
        items={[
          ...(onEdit && !venue.archived ? [{ id: "edit", label: msg("venues.venue.edit"), onSelect: onEdit }] : []),
          ...(venue.archived ? [] : [{ id: "archive", label: msg("venues.venue.archive"), onSelect: archive, disabled: busy }]),
          { id: "delete", label: msg("venues.venue.delete"), onSelect: remove, tone: "danger", disabled: busy },
        ]}
      />
    </>
  );
}
