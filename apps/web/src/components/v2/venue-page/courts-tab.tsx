"use client";

// A venue's courts: their names, tags and order, and new ones. Hours and closures have tabs of their own; each court's menu opens them.
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { useConfirm } from "@/components/ui/confirm-provider";
import { TagChipInput } from "@/components/ui/tag-chip-input";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { createCourt } from "@/components/v2/shared/court-actions";
import { weekLines } from "@/components/v2/venue-page/hours-words";
import { useVenueWrites, WriteNotice, type RunWrite } from "@/components/v2/venue-page/use-venue-writes";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";
import { sharedWeek } from "@/lib/venue-hours";
import { moveCourt, type Court } from "@/lib/venue-list";
import type { CourtHoursRange } from "@/server/usecases/venues";

type Editing = { id: string; what: "name" | "tags" } | null;

export function CourtsTab({
  venueId,
  courts,
  orgId,
  orgSlug,
  canEdit,
  tagSuggestions,
}: {
  venueId: string;
  courts: Court[];
  orgId: string;
  orgSlug: string;
  canEdit: boolean;
  /** Tags already in use anywhere in the organisation, most used first. */
  tagSuggestions: string[];
}) {
  const msg = useMsg();
  const { busy, notice, error, run } = useVenueWrites();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const active = courts.filter((c) => !c.archived_at);
  const archived = courts.filter((c) => c.archived_at);
  const shared = sharedWeek(active).hours;

  /** True once the court is there, even when its hours were not saved: adding it again would make a second one. */
  const add = async (name: string, useShared: boolean) => {
    let added = false;
    await run(async () => {
      const court = await createCourt(orgId, venueId, name);
      added = true;
      if (!useShared || shared.length === 0) return;
      try {
        await apiV1(`/api/v1/orgs/${orgId}/venues/${venueId}/hours`, { method: "PUT", json: { court_ids: [court.id], hours: shared } });
      } catch {
        throw new Error(msg("venues.court.add.hoursFailed", { name }));
      }
    }, msg("venues.notice.courtAdded"));
    return added;
  };

  const move = (id: string, by: -1 | 1) =>
    run(() =>
      Promise.all(moveCourt(active, id, by).map((c) => apiV1(`/api/v1/orgs/${orgId}/courts/${c.id}`, { method: "PATCH", json: { sort: c.sort } }))),
    );

  return (
    <div className="space-y-4">
      <WriteNotice notice={notice} error={error} />
      {courts.length === 0 && <p className="card p-6 text-center text-sm text-slate-500">{msg("venues.courts.empty")}</p>}
      {active.length + (showArchived ? archived.length : 0) > 0 && (
        <ul className="card divide-y divide-slate-100">
          {[...active, ...(showArchived ? archived : [])].map((court) => (
            <CourtRow
              key={court.id}
              court={court}
              orgId={orgId}
              canEdit={canEdit}
              busy={busy}
              run={run}
              tagSuggestions={tagSuggestions}
              editing={editing?.id === court.id ? editing.what : null}
              onEdit={(what) => setEditing(what && { id: court.id, what })}
              isFirst={court.id === active[0]?.id}
              isLast={court.id === active.at(-1)?.id}
              onMove={(by) => move(court.id, by)}
              tabHref={(tab) => routes.directoryVenue(orgSlug, venueId, tab, court.id)}
            />
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <ToggleSwitch checked={showArchived} onChange={setShowArchived} testId="courts-show-archived">
          {msg("venues.showArchived")}
        </ToggleSwitch>
      )}
      {canEdit && <AddCourtForm busy={busy} shared={shared} onAdd={add} />}
    </div>
  );
}

export function CourtRow({
  court,
  orgId,
  canEdit,
  busy,
  run,
  tagSuggestions,
  editing,
  onEdit,
  isFirst,
  isLast,
  onMove,
  tabHref,
}: {
  court: Court;
  orgId: string;
  canEdit: boolean;
  busy: boolean;
  run: RunWrite;
  tagSuggestions: string[];
  editing: "name" | "tags" | null;
  onEdit: (what: "name" | "tags" | null) => void;
  isFirst: boolean;
  isLast: boolean;
  onMove: (by: -1 | 1) => Promise<unknown>;
  tabHref: (tab: "hours" | "closures") => string;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const confirm = useConfirm();
  const archived = court.archived_at !== null;

  const archive = async () => {
    const ok = await confirm({
      title: msg("venues.court.confirmArchive.title"),
      body: msg("venues.court.confirmArchive.body"),
      confirmLabel: msg("venues.court.confirmArchive.confirm"),
      size: "touch",
    });
    if (ok) await run(() => apiV1(`/api/v1/orgs/${orgId}/courts/${court.id}/archive`, { method: "POST" }), msg("venues.notice.courtArchived"));
  };
  const remove = async () => {
    const ok = await confirm({
      title: msg("venues.court.confirmDelete.title"),
      body: msg("venues.court.confirmDelete.body"),
      confirmLabel: msg("venues.court.confirmDelete.confirm"),
      tone: "danger",
      size: "touch",
    });
    if (ok) await run(() => apiV1(`/api/v1/orgs/${orgId}/courts/${court.id}`, { method: "DELETE" }), msg("venues.notice.courtDeleted"));
  };
  const rename = async (name: string) => {
    if (await run(() => apiV1(`/api/v1/orgs/${orgId}/courts/${court.id}`, { method: "PATCH", json: { name } }), msg("venues.notice.courtUpdated"))) onEdit(null);
  };

  const items = [
    { id: "rename", label: msg("venues.court.rename"), onSelect: () => onEdit("name") },
    { id: "tags", label: msg("venues.court.editTags"), onSelect: () => onEdit("tags") },
    { id: "hours", label: msg("venues.court.editHours"), onSelect: () => router.push(tabHref("hours")) },
    { id: "closures", label: msg("venues.court.closeDays"), onSelect: () => router.push(tabHref("closures")) },
    { id: "up", label: msg("venues.court.moveUp"), onSelect: async () => void (await onMove(-1)), disabled: busy || isFirst },
    { id: "down", label: msg("venues.court.moveDown"), onSelect: async () => void (await onMove(1)), disabled: busy || isLast },
    { id: "archive", label: msg("venues.court.archive"), onSelect: archive, disabled: busy },
  ];
  const deletion = { id: "delete", label: msg("venues.court.delete"), onSelect: remove, tone: "danger" as const, disabled: busy };

  return (
    <li data-testid="court-row" data-court-id={court.id} className={`p-3 sm:px-4 ${archived ? "bg-slate-50" : ""}`}>
      <div className="flex items-start gap-2">
        <div className="grid min-w-0 flex-1 gap-x-6 gap-y-1 py-2.5 md:grid-cols-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words font-semibold text-slate-900">{court.name}</h3>
            {archived && <span className="badge bg-slate-200 text-slate-700">{msg("venues.court.archived")}</span>}
            {court.tags.map((tag) => (
              <span key={tag} className="chip lowercase">
                {tag}
              </span>
            ))}
          </div>
          <div className="text-sm text-slate-500">
            {weekLines(court.hours, msg, locale).map((line) => (
              <p key={line} className="tabular-nums">
                {line}
              </p>
            ))}
          </div>
        </div>
        {canEdit && (
          <div className="flex shrink-0 items-center gap-1">
            {archived && (
              <button
                type="button"
                data-testid="court-restore"
                disabled={busy}
                onClick={() => void run(() => apiV1(`/api/v1/orgs/${orgId}/courts/${court.id}/archive`, { method: "DELETE" }), msg("venues.notice.courtUnarchived"))}
                className="btn btn-ghost min-h-11 px-3 py-1.5 text-xs"
              >
                {msg("venues.court.unarchive")}
              </button>
            )}
            <ActionMenu
              label={msg("venues.menu.actionsFor", { name: court.name })}
              testId="court-menu"
              items={archived ? [deletion] : [...items, deletion]}
            />
          </div>
        )}
      </div>
      {editing === "name" && <RenameForm name={court.name} busy={busy} onSave={rename} onCancel={() => onEdit(null)} />}
      {editing === "tags" && (
        <EditBox>
          <TagChipInput
            value={court.tags}
            onChange={(tags) => void run(() => apiV1(`/api/v1/orgs/${orgId}/courts/${court.id}`, { method: "PATCH", json: { tags } }))}
            suggestions={tagSuggestions}
            disabled={busy}
            label={msg("venues.court.tagsLabel")}
            placeholder={msg("tags.placeholder")}
            addLabel={msg("tags.add")}
            removeLabelFor={(tag) => msg("tags.remove", { tag })}
            suggestionsLabel={msg("tags.suggestions")}
          />
          <button type="button" onClick={() => onEdit(null)} className="btn btn-ghost min-h-11">
            {msg("venues.court.done")}
          </button>
        </EditBox>
      )}
    </li>
  );
}

const EditBox = ({ children }: { children: ReactNode }) => <div className="mt-2 space-y-3 rounded-lg bg-purple-50/60 p-3">{children}</div>;

export function RenameForm({
  name,
  busy,
  onSave,
  onCancel,
}: {
  name: string;
  busy: boolean;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const msg = useMsg();
  const [draft, setDraft] = useState(name);
  return (
    <form
      className="mt-2 flex flex-wrap gap-2 rounded-lg bg-purple-50/60 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) void onSave(draft.trim());
      }}
    >
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        aria-label={msg("venues.court.editName")}
        className="input min-h-11 min-w-0 flex-1 basis-48"
      />
      <button type="submit" disabled={busy || !draft.trim()} className="btn btn-primary min-h-11">
        {msg("venues.venue.save")}
      </button>
      <button type="button" onClick={onCancel} className="btn btn-ghost min-h-11">
        {msg("confirm.cancel")}
      </button>
    </form>
  );
}

export function AddCourtForm({
  busy,
  shared,
  onAdd,
}: {
  busy: boolean;
  /** The week the venue's courts share: offered to the new one. Empty when there is none. */
  shared: CourtHoursRange[];
  /** Answers whether the court is there now, which is when its name leaves the form. */
  onAdd: (name: string, useShared: boolean) => Promise<boolean>;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const [name, setName] = useState("");
  const [useShared, setUseShared] = useState(true);
  return (
    <form
      data-testid="court-add-form"
      className="card space-y-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim() && (await onAdd(name.trim(), useShared))) setName("");
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-48">
          <span className="label">{msg("venues.court.add.name")}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={msg("venues.court.add.namePlaceholder")}
            className="input min-h-11"
          />
        </label>
        <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary min-h-11">
          {busy ? msg("venues.court.add.submitting") : msg("venues.court.add.submit")}
        </button>
      </div>
      {shared.length > 0 && (
        <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={useShared}
            onChange={(e) => setUseShared(e.target.checked)}
            className="h-5 w-5 shrink-0 rounded border-purple-200 accent-purple-600"
          />
          {msg("venues.court.add.shared", { hours: weekLines(shared, msg, locale).join(", ") })}
        </label>
      )}
    </form>
  );
}
