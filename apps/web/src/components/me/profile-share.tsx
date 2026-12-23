"use client";
// The ways into the share panel on /me (spec 2026-12-22 player home, Part 2): a button in the header and a section in the Settings
// tab. Both open the one panel this holds. Someone with no player record on a roster has nothing to share and sees neither; a player
// under 16 has no button, and the section says who decides.
import { useRouter } from "next/navigation";
import { createContext, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import type { MyPerson } from "@/server/usecases/me";
import type { MyPlayerProfile } from "@/server/usecases/player-profile";
import { ConsentsContext, useConsents } from "./consents";
import { ProfileSharePanel } from "./profile-share-panel";

const ProfileShareContext = createContext<{ profile: MyPlayerProfile; open: (e: MouseEvent<HTMLButtonElement>) => void } | null>(null);

export function ProfileShareProvider({
  profile: loaded,
  persons,
  readOnly,
  children,
}: {
  profile: MyPlayerProfile;
  persons: MyPerson[];
  /** A staff view of the account: the panel opens, and changes nothing. */
  readOnly: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState(loaded);
  const [isOpen, setOpen] = useState(false);
  const consents = useConsents();
  const share = useMemo(
    () => ({
      profile,
      open: (e: MouseEvent<HTMLButtonElement>) => {
        // Safari does not focus a pressed button, and the dialog hands focus back to what had it.
        e.currentTarget.focus();
        setOpen(true);
      },
    }),
    [profile],
  );
  return (
    <ConsentsContext value={consents}>
      <ProfileShareContext value={share}>{children}</ProfileShareContext>
      {isOpen && (
        <ProfileSharePanel
          profile={profile}
          persons={persons}
          consents={consents}
          readOnly={readOnly}
          onProfile={setProfile}
          // The same lock now holds the club switches on the page behind it.
          onLocked={() => router.refresh()}
          onClose={() => setOpen(false)}
        />
      )}
    </ConsentsContext>
  );
}

export function ShareProfileButton() {
  const share = useContext(ProfileShareContext);
  const msg = useMsg();
  if (!share || share.profile.blocked !== null) return null;
  return (
    <button type="button" aria-haspopup="dialog" data-testid="me-share-open" onClick={share.open} className="btn btn-primary min-h-11 w-full sm:w-auto">
      {msg("me.share.button")}
    </button>
  );
}

export function ProfileShareRow() {
  const share = useContext(ProfileShareContext);
  const msg = useMsg();
  if (!share || share.profile.blocked === "no_player_record") return null;
  const locked = share.profile.blocked === "under_16";
  return (
    <section data-testid="me-share-section">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{msg("me.share.section")}</h2>
      <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="min-w-0 text-sm text-slate-600">{msg(locked ? "me.share.locked" : share.profile.on ? "me.share.on" : "me.share.off")}</p>
        {!locked && (
          <button type="button" aria-haspopup="dialog" data-testid="me-share-row-open" onClick={share.open} className="btn btn-ghost min-h-11">
            {msg("me.share.button")}
          </button>
        )}
      </div>
    </section>
  );
}
