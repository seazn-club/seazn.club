"use client";
// /me's Settings tab: what is public about the player, club by club, and their Lichess account. The two cards moved here from
// the page as they were (player home redesign, task 1).
import { useRouter } from "next/navigation";
import { LichessLinkCard } from "@/components/lichess-link-card";
import { ConsentCard, type ConsentPerson } from "./consent-card";

export function SettingsTab({
  persons,
  lichess,
}: {
  persons: ConsentPerson[];
  lichess: { linkedUsername: string | null; needsReconsent: boolean; configured: boolean };
}) {
  const router = useRouter();
  return (
    <div className="space-y-6">
      {/* The header above the tabs shows the same photo, so it is read again when the photo changes here. */}
      {persons.length > 0 && <ConsentCard persons={persons} onPhotoChange={() => router.refresh()} />}
      <LichessLinkCard {...lichess} next="/me" />
    </div>
  );
}
