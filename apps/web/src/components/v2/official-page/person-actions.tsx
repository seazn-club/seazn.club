"use client";

// What an editor can do with the record behind an official: change it, their consent included, and merge it with another of the same person.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import type { StoredPerson } from "@/components/v2/person-form";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import { routes } from "@/lib/routes";

export function OfficialPersonActions({ orgSlug, person }: { orgSlug: string; person: StoredPerson & { id: string } }) {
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
      {editing && <EditPlayerDialog person={person} onClose={() => setEditing(false)} />}
    </div>
  );
}
