"use client";

// The gantry's account menu (owner picked Option A, 2026-11-11; mock of record: nav-account-menu-mocks section A, layout only -
// built in the house night/cream/lime). ONE trigger at the right end of the bar - the avatar, and from `lg` the display name -
// replaces the Settings icon, the name, Sign out and the Player home link. It opens who you are, every organisation (the current
// one ticked; choosing another switches to it), Organisation settings / Plan & Billing / Account / Player home (phones only: from
// `md` a claimed player has Player | App in the bar), and Sign out last.
//
// One DOM, branched: below `md` the panel is a bottom sheet over a scrim with 48px rows (a phone can switch org for the first
// time - the org chip is hidden there); from `md` the same panel is a ~300px dropdown anchored under the trigger's right edge.
// How it opens, closes and answers the keyboard is use-gantry-menu.ts.
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, CircleUserRound, CreditCard, LogOut, Plus, Settings, UserRound } from "lucide-react";
import { resetOnBfcacheRestore, accountMenuModel, initialsOf, type AccountMenuModel, type AccountMenuOrgInput } from "@/lib/account-menu";
import { switchActiveOrg } from "@/lib/org-switch";
import { useSignOut } from "@/components/logout-button";
import { GANTRY_GRIP, GANTRY_ITEM as ITEM, GANTRY_PANEL, GANTRY_SCRIM, gantryPanelStyle, useGantryMenu, type GantryMenuPosition } from "@/components/use-gantry-menu";
import type { OrgRole } from "@/lib/types";

/** Localized copy, resolved by the server parent (Nav) - client islands can't import the server-only t(). */
export interface AccountMenuLabels {
  /** The trigger's accessible name, and the menu's. */
  menu: string;
  organisation: string;
  newOrg: string;
  orgSettings: string;
  /** The Plan & Billing settings tab (the tab's own label, `payments.planBilling`). */
  planBilling: string;
  /** The personal Account settings tab. */
  profile: string;
  playerHome: string;
  signOut: string;
  switching: string;
  /** Inline error row: a switch or sign-out that could not complete. */
  error: string;
  /** The role hint for each role that cannot edit (a viewer). */
  roles: Partial<Record<OrgRole, string>>;
}

export interface AccountMenuProps {
  user: { displayName: string; email: string | null };
  orgs: AccountMenuOrgInput[];
  /** The org the chrome is showing (Nav's pickActiveOrg), or null without one. */
  activeOrgId: string | null;
  isPlayer: boolean;
  labels: AccountMenuLabels;
}

const ICON = "h-4 w-4 shrink-0 text-cream/55 transition-colors group-hover:text-lime-400 group-focus-visible:text-lime-400";

function Avatar({ initials, size }: { initials: string; size: "sm" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-lime-400 font-bold text-night ${
        size === "lg" ? "h-10 w-10 text-sm" : "h-7 w-7 text-[11px]"
      }`}
    >
      {initials}
    </span>
  );
}

function OrgMark({ org }: { org: AccountMenuModel["orgs"][number] }) {
  if (org.logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={org.logoUrl} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover ring-1 ring-cream/15" />;
  }
  return (
    <span
      aria-hidden="true"
      className={`grid h-6 w-6 shrink-0 place-items-center rounded-md text-[10px] font-bold ${
        org.current ? "bg-lime-400/15 text-lime-300" : "bg-cream/10 text-cream/70 transition-colors group-hover:text-lime-400 group-focus-visible:text-lime-400"
      }`}
    >
      {org.initials}
    </span>
  );
}

/** The open menu itself: hookless and props-only, so every state's item set can be rendered and read in a test. */
export function AccountMenuPanel({
  id,
  user,
  model,
  labels,
  busyOrgId,
  busy = false,
  error = null,
  position,
  onSwitch,
  onSignOut,
  onClose,
  onKeyDown,
  panelRef,
}: {
  id: string;
  user: AccountMenuProps["user"];
  model: AccountMenuModel;
  labels: AccountMenuLabels;
  busyOrgId: string | null;
  /** Any action in flight (a switch that navigated, or a sign-out): every row is held until the page unloads. */
  busy?: boolean;
  /** Inline error row copy, or null. */
  error?: string | null;
  position: GantryMenuPosition | null;
  onSwitch: (orgId: string) => void;
  onSignOut: () => void;
  onClose: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  panelRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={panelRef}
      id={id}
      // One DOM: the phone sheet is a modal dialog over a scrim; the same container is the md+ dropdown.
      role="dialog"
      aria-modal="true"
      aria-label={labels.menu}
      data-testid="account-menu"
      style={gantryPanelStyle(position)}
      onKeyDown={onKeyDown}
      className={GANTRY_PANEL}
    >
      <div aria-hidden="true" className={GANTRY_GRIP} />
      <div className="flex min-w-0 items-center gap-3 border-b border-cream/10 px-4 py-3.5">
        <Avatar initials={initialsOf(user.displayName, user.email ?? "")} size="lg" />
        <div className="min-w-0">
          <p className="truncate font-semibold text-cream">{user.displayName}</p>
          {user.email ? <p className="truncate text-xs text-cream/60">{user.email}</p> : null}
        </div>
      </div>
      <div role="menu" aria-label={labels.menu}>
        <div role="group" aria-label={labels.organisation} className="min-w-0 p-1.5">
          <p aria-hidden="true" className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-cream/50">
            {labels.organisation}
          </p>
          {model.orgs.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitemradio"
              aria-checked={o.current}
              data-testid={`account-menu-org-${o.slug}`}
              disabled={busy || busyOrgId !== null}
              onClick={() => onSwitch(o.id)}
              className={`${ITEM} ${o.current ? "font-semibold text-cream" : ""}`}
            >
              <OrgMark org={o} />
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              {o.roleHint && labels.roles[o.roleHint] ? (
                <span className="shrink-0 text-xs font-normal text-cream/50">{labels.roles[o.roleHint]}</span>
              ) : null}
              {busyOrgId === o.id ? <span className="shrink-0 text-xs font-normal text-cream/60">{labels.switching}</span> : null}
              {o.current ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-lime-400" strokeWidth={2.25} /> : null}
            </button>
          ))}
          <Link
            href={model.newOrgHref}
            role="menuitem"
            data-testid="account-menu-new-org"
            onClick={onClose}
            className={`${ITEM} text-lime-300 hover:text-lime-200`}
          >
            <Plus aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={2} />
            {labels.newOrg}
          </Link>
        </div>
        <div role="group" className="border-t border-cream/10 p-1.5">
          {model.settingsHref ? (
            <Link href={model.settingsHref} role="menuitem" data-testid="account-menu-settings" onClick={onClose} className={ITEM}>
              <Settings aria-hidden="true" className={ICON} strokeWidth={1.75} />
              {labels.orgSettings}
            </Link>
          ) : null}
          {model.billingHref ? (
            <Link href={model.billingHref} role="menuitem" data-testid="account-menu-billing" onClick={onClose} className={ITEM}>
              <CreditCard aria-hidden="true" className={ICON} strokeWidth={1.75} />
              {labels.planBilling}
            </Link>
          ) : null}
          {model.profileHref ? (
            <Link href={model.profileHref} role="menuitem" data-testid="account-menu-profile" onClick={onClose} className={ITEM}>
              <UserRound aria-hidden="true" className={ICON} strokeWidth={1.75} />
              {labels.profile}
            </Link>
          ) : null}
          {model.playerHomeHref ? (
            // From `md` the bar's own Player | App switch is the way over (nav.tsx), so this row is a phone's.
            <Link href={model.playerHomeHref} role="menuitem" data-testid="account-menu-player-home" onClick={onClose} className={`${ITEM} md:hidden`}>
              <CircleUserRound aria-hidden="true" className={ICON} strokeWidth={1.75} />
              {labels.playerHome}
            </Link>
          ) : null}
        </div>
        <div role="group" className="border-t border-cream/10 p-1.5">
          {error ? (
            <p role="alert" data-testid="account-menu-error" className="px-2.5 py-2 text-xs text-red-300">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            role="menuitem"
            data-testid="account-menu-signout"
            disabled={busy || busyOrgId !== null}
            onClick={onSignOut}
            className={`${ITEM} text-red-300 hover:bg-red-500/10 hover:text-red-200 disabled:opacity-60`}
          >
            <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            {labels.signOut}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AccountMenu({ user, orgs, activeOrgId, isPlayer, labels }: AccountMenuProps) {
  const { open, position, menuId, rootRef, triggerRef, panelRef, scrimRef, toggle, close, onPanelKeyDown } = useGantryMenu();
  const [busyOrgId, setBusyOrgId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Synchronous twin of the busy state: two taps in one tick both see the same stale render, so the guard reads this.
  const busyRef = useRef(false);
  const pathname = usePathname();
  const signOut = useSignOut();
  const model = accountMenuModel({ orgs, activeOrgId, isPlayer });

  // Back/forward can restore this page from the bfcache with its state intact: a switch or sign-out that was in flight would leave
  // the menu disabled for good. Reset the hold (ref AND state, so the double-submit guard re-arms) and close.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) =>
      resetOnBfcacheRestore(e, () => {
        busyRef.current = false;
        setBusy(false);
        setBusyOrgId(null);
        close();
      });
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [close]);

  async function onSwitch(orgId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusyOrgId(orgId);
    let hold = false;
    try {
      const result = await switchActiveOrg({ orgs, fromId: model.current?.id ?? null, toId: orgId, pathname });
      // A "navigated" switch stays busy until the page unloads: re-enabling the rows would let a second tap POST again.
      if (result === "navigated") hold = true;
      else close();
    } catch {
      setError(labels.error);
    } finally {
      if (!hold) {
        busyRef.current = false;
        setBusyOrgId(null);
      }
    }
  }

  async function onSignOut() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    try {
      await signOut();
      // Success keeps the hold: the soft navigation to "/" unmounts the gantry.
    } catch {
      setError(labels.error);
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className="relative flex min-w-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="account-menu-trigger"
        aria-label={labels.menu}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
        // One 32px box like every gantry control (`min-h-8`). Below `lg` the avatar alone; from `lg` a pill with the name - from `xl`,
        // and shorter, for a claimed player, whose bar also holds Player | App (the width budget is nav.tsx's).
        className={`flex min-h-8 min-w-0 items-center gap-2 rounded-full p-0.5 transition-colors hover:bg-cream/10 lg:border lg:pr-2.5 ${
          open ? "bg-cream/10 lg:border-lime-400/60" : "lg:border-cream/15 lg:bg-cream/[0.07]"
        }`}
      >
        <Avatar initials={initialsOf(user.displayName, user.email ?? "")} size="sm" />
        <span className={`hidden min-w-0 truncate text-sm font-medium text-cream/85 ${isPlayer ? "max-w-[8rem] xl:block" : "max-w-[12rem] lg:block"}`}>{user.displayName}</span>
        <ChevronDown
          aria-hidden="true"
          className={`hidden h-3.5 w-3.5 shrink-0 text-cream/60 transition-transform lg:block ${open ? "rotate-180" : ""}`}
          strokeWidth={2}
        />
      </button>
      {open
        ? createPortal(
            <>
              <div
                ref={scrimRef}
                aria-hidden="true"
                data-testid="account-menu-scrim"
                onClick={() => close()}
                className={GANTRY_SCRIM}
              />
              <AccountMenuPanel
                id={menuId}
                user={user}
                model={model}
                labels={labels}
                busyOrgId={busyOrgId}
                busy={busy}
                error={error}
                position={position}
                onSwitch={(id) => void onSwitch(id)}
                onSignOut={() => void onSignOut()}
                onClose={() => close()}
                onKeyDown={onPanelKeyDown}
                panelRef={panelRef}
              />
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
