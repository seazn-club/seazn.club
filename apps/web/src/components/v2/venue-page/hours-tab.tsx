"use client";

// A venue's weekly hours. The week most courts have is edited once, for all of them; under it, each court either uses that week or has
// its own. Nothing stores "uses the shared week": it is what the courts' hours say (lib/venue-hours.ts).
import { useEffect, useRef, useState } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { courtsInWords, weekLines } from "@/components/v2/venue-page/hours-words";
import { OutsideHours, useVenueWrites, WriteNotice, type SavedCourts } from "@/components/v2/venue-page/use-venue-writes";
import { WeekEditor } from "@/components/v2/venue-page/week-editor";
import { apiV1 } from "@/lib/client-v1";
import { sharedWeek, weekKey } from "@/lib/venue-hours";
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
  // What is changed in the shared week and not saved yet is for the courts that had that week when the change began. Until they have it,
  // their week stays the shared one on this page, whichever week most courts get meanwhile.
  const [change, setChange] = useState<{ week: CourtHoursRange[]; savedTo: string[] | null } | null>(null);
  const [edition, setEdition] = useState(0);
  const [dropped, setDropped] = useState(false);
  const having = (week: CourtHoursRange[]) => active.filter((c) => weekKey(c.hours) === weekKey(week)).map((c) => c.id);
  // None of them has that week any more: the page brings what was saved, or they were given other hours. A new editor starts.
  if (change && !having(change.week).some((id) => !change.savedTo || change.savedTo.includes(id))) {
    setChange(null);
    setEdition(edition + 1);
    setDropped(!change.savedTo);
  }
  const editor = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // In braces: newer browsers answer with a promise, and React would call that as a clean-up.
    editor.current?.scrollIntoView({ block: "center" });
  }, []);

  const week = change ? change.week : sharedWeek(active).hours;
  const none = week.length === 0;
  /** The courts named above the shared week, and the ones it is saved to. Without any hours yet, that is every court. */
  const sharing = having(week);
  const named = courtsInWords(sharing, active, msg, locale);

  const save = (courtIds: string[], hours: CourtHoursRange[]) => {
    setSaved(null);
    setDropped(false);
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
          {!none
            ? plural("venues.hours.shared.who", sharing.length, { courts: named })
            : sharing.length === active.length
              ? msg("venues.hours.shared.none")
              : msg("venues.hours.noneFor", { names: named })}
        </p>
        <div role="alert">
          {dropped && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{msg("venues.hours.shared.dropped")}</p>}
        </div>
        {canEdit ? (
          <WeekEditor
            key={edition}
            hours={week}
            busy={busy}
            onChange={() => {
              setDropped(false);
              setChange({ week, savedTo: null });
            }}
            onSave={async (hours) => {
              if (await save(sharing, hours)) setChange({ week, savedTo: sharing });
            }}
          />
        ) : (
          <Lines hours={week} />
        )}
      </section>

      {active.length > 1 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-900">{msg("venues.hours.courts.title")}</h2>
          <ul className="card divide-y divide-slate-100">
            {active.map((court) => {
              const follows = !none && sharing.includes(court.id);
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
                            onClick={() => save([court.id], week)}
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
