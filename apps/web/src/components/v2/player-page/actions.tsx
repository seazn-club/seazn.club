"use client";

// What an editor can do with a player from their own page. A viewer is not given it.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import type { DupPerson } from "@/components/v2/duplicates-panel";
import { InviteClaim } from "@/components/v2/invite-claim";
import { EditPlayerDialog } from "@/components/v2/player-page/edit-dialog";
import Link from "@/components/ui/console-link";
import { HelpNote } from "@/components/ui/help-note";
import { mergeHref, type ListBehind } from "@/lib/merge-address";

export function PlayerActions({
  orgSlug,
  person,
  claimPending,
  behind,
}: {
  orgSlug: string;
  person: DupPerson & { consent: { public_name: boolean; public_photo: boolean } };
  claimPending: boolean;
  /** The list this page was opened from. */
  behind: ListBehind;
}) {
  const msg = useMsg();
  const [editing, setEditing] = useState(false);
  return (
    <div data-testid="player-actions" className="mt-5 border-t border-purple-100 pt-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setEditing(true)} className="btn btn-primary min-h-11">
          {msg("persons.page.edit")}
        </button>
        <InviteClaim personId={person.id} personName={person.full_name} claimed={person.user_id !== null} claimPending={claimPending} />
        <Link href={mergeHref(orgSlug, { keep: person.id }, behind)} className="btn btn-ghost min-h-11">
          {msg("persons.page.merge")}
        </Link>
      </div>
      <HelpNote id="persons.public-cards" className="mt-1" />
      {editing && <EditPlayerDialog person={person} onClose={() => setEditing(false)} />}
    </div>
  );
}
