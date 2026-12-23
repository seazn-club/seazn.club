"use client";

// What an editor can do with the record behind an official: change it, their consent included, and merge it with another of the same person.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import type { StoredPerson } from "@/components/v2/person-form";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";

export function OfficialPersonActions({
  orgSlug,
  official,
  person,
}: {
  orgSlug: string;
  official: { id: string; display_name: string };
  person: StoredPerson & { id: string };
}) {
  const msg = useMsg();
  const [editing, setEditing] = useState(false);
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" onClick={() => setEditing(true)} className="btn btn-ghost min-h-11">
        {msg("persons.page.edit")}
      </button>
      <Link href={routes.directoryDuplicates(orgSlug, { keep: person.id })} className="btn btn-ghost min-h-11">
        {msg("officials.page.details.merge")}
      </Link>
      {editing && (
        <EditPlayerDialog
          person={person}
          // The Officials list and the schedules show the official's own name, not the record's.
          alsoNamed={{
            name: official.display_name,
            differs: msg("officials.page.details.listedAs", { name: official.display_name }),
            rename: (display_name) => apiV1(`/api/v1/officials/${official.id}`, { method: "PATCH", json: { display_name } }),
            failed: msg("officials.page.details.renameFailed"),
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
