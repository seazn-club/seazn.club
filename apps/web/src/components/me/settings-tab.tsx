"use client";
// /me's Settings tab (spec 2026-12-22 player home, Part 1): the public profile, what is public about the player, a card for each
// club, then the accounts they connected. The link to Lichess comes back to this tab (`pickMeTab`).
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { LichessLinkCard } from "@/components/lichess-link-card";
import { ConsentCard, type ConsentPerson } from "./consent-card";
import { ProfileShareRow } from "./profile-share";

export function SettingsTab({
  persons,
  readOnly = false,
  lichess,
}: {
  persons: ConsentPerson[];
  /** A staff view of the account. */
  readOnly?: boolean;
  lichess: { linkedUsername: string | null; needsReconsent: boolean; configured: boolean };
}) {
  const router = useRouter();
  const msg = useMsg();
  return (
    <div className="space-y-8">
      <ProfileShareRow />
      {/* The header above the tabs shows the same photo, so it is read again when the photo changes here. */}
      {persons.length > 0 && <ConsentCard persons={persons} readOnly={readOnly} onPhotoChange={() => router.refresh()} />}
      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-800">{msg("me.settings.accounts")}</h2>
        <LichessLinkCard {...lichess} next="/me" underHeading />
      </section>
    </div>
  );
}
