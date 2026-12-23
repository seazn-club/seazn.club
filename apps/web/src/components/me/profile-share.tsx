"use client";
// The ways into the share panel on /me (spec 2026-12-22 player home, Part 2): a button in the header and a section in the Settings
// tab. Both open the one panel this holds. Someone with no player record on a roster has nothing to share and sees neither; a player
// under 16 has no button, and the section says who decides.
//
// WHAT THEY SAY IS WHAT IS STORED. The page can be older than that: Back draws /me again from what it was first sent with, and another
// tab or a phone may have changed the link since. So it is read again where that can be so, and until the answer nothing says on or off.
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { apiV1 } from "@/lib/client-v1";
import type { MyPerson } from "@/server/usecases/me";
import type { MyPlayerProfile } from "@/server/usecases/player-profile";
import { ConsentsContext, useConsents } from "./consents";
import { linkSays, ProfileSharePanel, type Standing } from "./profile-share-panel";

const ProfileShareContext = createContext<{
  profile: MyPlayerProfile;
  standing: Standing;
  open: (e: MouseEvent<HTMLButtonElement>) => void;
} | null>(null);

/** Whether this document has drawn a /me before. The first is as fresh as the page; a later one may come from the router's memory. */
let drawnBefore = false;

/** What is stored, as the page was sent it, then as it is read or saved. */
function useStoredProfile(loaded: MyPlayerProfile, readConsents: () => Promise<unknown>) {
  const [profile, setProfile] = useState(loaded);
  const [standing, setStanding] = useState<Standing>(() => (drawnBefore ? "checking" : "known"));
  // The page itself was read again: after a new photo, or an age that locks it.
  const [from, setFrom] = useState(loaded);
  if (from !== loaded) {
    setFrom(loaded);
    setStanding("checking");
  }
  /** Which answer is the newest: one that a later read or save has overtaken is not taken. */
  const newest = useRef(0);

  const take = useCallback((now: MyPlayerProfile) => {
    newest.current++;
    setProfile(now);
    setStanding("known");
  }, []);

  const ask = useCallback(() => {
    const mine = ++newest.current;
    const link = apiV1<MyPlayerProfile | undefined>("/api/v1/me/player-profile").catch(() => undefined);
    return Promise.all([link, readConsents()]).then(([now, consents]) => {
      const answered = now !== undefined && consents !== null;
      if (mine === newest.current) {
        if (answered) take(now);
        else setStanding("unknown");
      }
      return answered ? now : null;
    });
  }, [readConsents, take]);
  const read = useCallback(() => {
    setStanding("checking");
    return ask();
  }, [ask]);

  useEffect(() => {
    if (drawnBefore) void ask();
    drawnBefore = true;
  }, [loaded, ask]);

  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void read();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [read]);

  return { profile, standing, read, take };
}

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
  const consents = useConsents();
  const { profile, standing, read, take } = useStoredProfile(loaded, consents.read);
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      // A date under 16 takes away the button that opened the panel, and the dialog then has nothing to hand focus back to.
      if (document.activeElement === document.body) document.querySelector<HTMLElement>('main a[aria-current="page"]')?.focus();
    };
  }, [isOpen]);
  const share = useMemo(
    () => ({
      profile,
      standing,
      open: (e: MouseEvent<HTMLButtonElement>) => {
        // Safari does not focus a pressed button, and the dialog hands focus back to what had it.
        e.currentTarget.focus();
        setOpen(true);
        void read();
      },
    }),
    [profile, standing, read],
  );
  return (
    <ConsentsContext value={consents}>
      <ProfileShareContext value={share}>{children}</ProfileShareContext>
      {isOpen && (
        <ProfileSharePanel
          profile={profile}
          standing={standing}
          persons={persons}
          consents={consents}
          readOnly={readOnly}
          onProfile={take}
          onRead={read}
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
  const { profile, standing } = share;
  const locked = profile.blocked === "under_16";
  return (
    <section data-testid="me-share-section">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{msg("me.share.section")}</h2>
      <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 space-y-1 text-sm text-slate-600">
          {locked && <p>{msg("me.share.locked")}</p>}
          {(!locked || profile.switched_on) && <p>{msg(linkSays(profile, standing))}</p>}
        </div>
        {/* Under 16 there is nothing to share, but a link that was on is still theirs to turn off. */}
        {(!locked || profile.switched_on) && (
          <button type="button" aria-haspopup="dialog" data-testid="me-share-row-open" onClick={share.open} className="btn btn-ghost min-h-11">
            {msg("me.share.button")}
          </button>
        )}
      </div>
    </section>
  );
}
