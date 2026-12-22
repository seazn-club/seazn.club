"use client";

// What an editor can do with a player from their own page. A viewer is not given it.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import type { DupPerson } from "@/components/v2/duplicates-panel";
import { InviteClaim } from "@/components/v2/invite-claim";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import { MergeWithAnother } from "@/components/v2/player-page/merge-with-another";
import type { PlayersQuery } from "@/lib/players-list";

export function PlayerActions({
  orgSlug,
  person,
  claimPending,
  query,
}: {
  orgSlug: string;
  person: DupPerson & { consent: { public_name: boolean; public_photo: boolean } };
  claimPending: boolean;
  /** The list the page was opened from. */
  query: PlayersQuery;
}) {
  const msg = useMsg();
  const [editing, setEditing] = useState(false);
  return (
    <div data-testid="player-actions" className="mt-5 flex flex-wrap gap-2 border-t border-purple-100 pt-4">
      <button type="button" onClick={() => setEditing(true)} className="btn btn-primary min-h-11">
        {msg("persons.page.edit")}
      </button>
      <InviteClaim size="page" personId={person.id} personName={person.full_name} claimed={person.user_id !== null} claimPending={claimPending} />
      <MergeWithAnother orgSlug={orgSlug} person={person} query={query} />
      {editing && <EditPlayerDialog person={person} onClose={() => setEditing(false)} />}
    </div>
  );
}
