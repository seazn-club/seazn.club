"use client";

// A venue's weekly hours. The week most courts have is edited once, for all of them; under it, each court either uses that week or has
// its own. Nothing stores "uses the shared week": it is what the courts' hours say (lib/venue-hours.ts).
import { useEffect, useRef, useState } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { courtsInWords, weekLines } from "@/components/v2/venue-page/hours-words";
import { OutsideHours, useVenueWrites, WriteNotice, type SavedCourts } from "@/components/v2/venue-page/use-venue-writes";
import { WeekEditor } from "@/components/v2/venue-page/week-editor";
import { apiV1 } from "@/lib/client-v1";
import { sharedWeek } from "@/lib/venue-hours";
import type { Court } from "@/lib/venue-list";
import type { CourtHoursRange } from "@/server/usecases/venues";

export function HoursTab({
  venueId,
  courts,
  orgId,
  canEdit,
  opened,
}: {
  venueId: string;
  courts: Court[];
  orgId: string;
  canEdit: boolean;
  /** The court whose hours the address asks for. */
  opened?: string;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const { busy, notice, error, run } = useVenueWrites();
  const [saved, setSaved] = useState<SavedCourts | null>(null);
  const active = courts.filter((c) => !c.archived_at);
  const [editing, setEditing] = useState(active.length > 1 && active.some((c) => c.id === opened) ? opened! : null);
  // The shared week's editor holds what is changed in it and not saved yet. A refresh can make another week the shared one, so the week
  // cannot tell the editors apart: a new one starts when the page brings the week that this one saved.
  const [edition, setEdition] = useState(0);
  const [savedOver, setSavedOver] = useState<Court[] | null>(null);
  if (savedOver && savedOver !== courts) {
    setSavedOver(null);
    setEdition(edition + 1);
  }
  const editor = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // In braces: newer browsers answer with a promise, and React would call that as a clean-up.
    editor.current?.scrollIntoView({ block: "center" });
  }, []);

  const shared = sharedWeek(active);
  const none = shared.hours.length === 0;
  const all = active.map((c) => c.id);

  const save = (courtIds: string[], hours: CourtHoursRange[]) => {
    setSaved(null);
    return run(
      async () =>
        setSaved(await apiV1<SavedCourts>(`/api/v1/orgs/${orgId}/venues/${venueId}/hours`, { method: "PUT", json: { court_ids: courtIds, hours } })),
      msg("venues.hours.saved"),
    );
  };

  if (active.length === 0) return <p className="card p-6 text-center text-sm text-slate-500">{msg("venues.courts.empty")}</p>;

  return (
    <div className="space-y-4">
      <WriteNotice notice={notice} error={error} />
      <OutsideHours saved={saved} />

      <section className="card p-4 sm:p-5">
        <h2 className="font-semibold text-slate-900">{msg("venues.hours.shared.title")}</h2>
        <p className="text-sm text-slate-500">
          {none
            ? msg("venues.hours.shared.none")
            : plural("venues.hours.shared.who", shared.followers.length, { courts: courtsInWords(shared.followers, active, msg, locale) })}
        </p>
        {canEdit ? (
          <WeekEditor
            key={edition}
            hours={shared.hours}
            busy={busy}
            onSave={async (hours) => {
              if (await save(none ? all : shared.followers, hours)) setSavedOver(courts);
            }}
          />
        ) : (
          <Lines hours={shared.hours} />
        )}
      </section>

      {active.length > 1 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-900">{msg("venues.hours.courts.title")}</h2>
          <ul className="card divide-y divide-slate-100">
            {active.map((court) => {
              const follows = shared.followers.includes(court.id);
              return (
                <li
                  key={court.id}
                  ref={court.id === opened ? editor : undefined}
                  data-testid="court-hours"
                  data-court-id={court.id}
                  className="p-3 sm:px-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1 basis-40 py-1">
                      <h3 className="break-words font-semibold text-slate-900">{court.name}</h3>
                      {follows ? <p className="text-sm text-slate-500">{msg("venues.hours.follows")}</p> : <Lines hours={court.hours} />}
                    </div>
                    {canEdit && editing !== court.id && (
                      <div className="flex flex-wrap gap-2">
                        {!follows && !none && (
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={msg("venues.hours.useSharedFor", { court: court.name })}
                            onClick={() => save([court.id], shared.hours)}
                            className="btn btn-ghost min-h-11 px-3 text-xs"
                          >
                            {msg("venues.hours.useShared")}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={
                            follows || court.hours.length === 0
                              ? msg("venues.hours.setOwnFor", { court: court.name })
                              : msg("venues.page.editHoursOf", { courts: court.name })
                          }
                          onClick={() => setEditing(court.id)}
                          className="btn btn-ghost min-h-11 px-3 text-xs"
                        >
                          {msg(follows || court.hours.length === 0 ? "venues.hours.setOwn" : "venues.page.edit")}
                        </button>
                      </div>
                    )}
                  </div>
                  {editing === court.id && (
                    <WeekEditor
                      hours={court.hours}
                      busy={busy}
                      onSave={async (hours) => {
                        if (await save([court.id], hours)) setEditing(null);
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Lines({ hours }: { hours: CourtHoursRange[] }) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  return weekLines(hours, msg, locale).map((line) => (
    <p key={line} className="text-sm tabular-nums text-slate-600">
      {line}
    </p>
  ));
}
