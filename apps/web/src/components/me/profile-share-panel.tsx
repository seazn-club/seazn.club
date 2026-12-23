"use client";
// The share panel (spec 2026-12-22 player home, Part 2; mockup php01, section 3): the public profile's link, on or off, the name on the
// page, and each club's own "Show my name publicly". A sheet on a phone and a dialog above it (the house `Modal`).
//
// The name comes before the link, because the address is made from it once and never changes. A date of birth is asked for once, where no
// club has one. A date under 16 is confirmed first: the server keeps it, and from then on only an organiser can correct it.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { slimSwitch as SlimSwitch } from "@/components/sponsors/slim-switch";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { fmtPublicDate } from "@/lib/format";
import { consentLocked } from "@/lib/guardian";
import type { MessageKey } from "@/lib/messages";
import { isPlausibleDob, profileAddress } from "@/lib/player-profile";
import { isProfileName, PROFILE_ERRORS, PROFILE_NAME_MAX } from "@/lib/player-profile-constants";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { routes } from "@/lib/routes";
import { useOrigin } from "@/lib/use-client-snapshot";
import type { MyPerson } from "@/server/usecases/me";
import type { MyPlayerProfile } from "@/server/usecases/player-profile";
import type { Consents } from "./consents";
import { isPlayerRecord } from "./me-tabs-model";

/** Where a refusal is said: beside the field it is about, or beside the link's own switch or button. */
type Errors = Partial<Record<"name" | "dob" | "link", MessageKey>>;

const REFUSALS: Readonly<Record<string, Errors>> = {
  [PROFILE_ERRORS.DOB_NEEDED]: { dob: "register.errors.dob" },
  [PROFILE_ERRORS.DOB_INVALID]: { dob: "me.share.error.dob" },
  [PROFILE_ERRORS.DOB_AT_CLUB]: { dob: "me.share.error.dobAtClub" },
  [PROFILE_ERRORS.NO_PLAYER_RECORD]: { link: "me.share.error.noRecord" },
  [PROFILE_ERRORS.IMPERSONATED]: { link: "me.share.staff" },
};

export interface ProfileSharePanelProps {
  profile: MyPlayerProfile;
  /** Every record the account has claimed; the panel picks the clubs it plays at. */
  persons: MyPerson[];
  consents: Consents;
  /** A staff view of the account. */
  readOnly: boolean;
  onProfile: (profile: MyPlayerProfile) => void;
  /** The date given locked the account's public settings, not only this panel's. */
  onLocked: () => void;
  onClose: () => void;
}

export function ProfileSharePanel({ profile, persons, consents, readOnly, onProfile, onLocked, onClose }: ProfileSharePanelProps) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const origin = useOrigin();
  const id = useId();
  const [typed, setTyped] = useState(profile.name ?? profile.suggested_name ?? "");
  const [dob, setDob] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  // A second press can come before the render that disables the first.
  const inFlight = useRef(false);

  // What was pressed is gone after some steps (the "Turn on link" button once it is on), and focus would fall out of the dialog.
  const nameField = useRef<HTMLInputElement>(null);
  const dobField = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const lockedNote = useRef<HTMLParagraphElement>(null);
  const [focus, setFocus] = useState<{ on: "name" | "dob" | "question" | "copy" | "locked" } | null>(null);
  useEffect(() => {
    if (focus === null) return;
    const at = { name: nameField, dob: dobField, question, copy: copyButton, locked: lockedNote }[focus.on];
    at.current?.focus();
  }, [focus]);

  const name = typed.trim();
  const nameOk = isProfileName(name);
  const address = (slug: string) => `${origin}${routes.playerProfile(slug)}`;
  /** As people say it. */
  const spoken = (slug: string) => address(slug).replace(/^https?:\/\//, "");
  const made = nameOk ? profileAddress(name) : null;

  async function save(method: "PUT" | "PATCH" | "DELETE", json?: { name: string; dob?: string }): Promise<boolean> {
    if (inFlight.current || readOnly) return false;
    inFlight.current = true;
    setBusy(true);
    setErrors({});
    setNotice(null);
    try {
      const saved = await apiV1<MyPlayerProfile>("/api/v1/me/player-profile", { method, json });
      onProfile(saved);
      if (saved.name !== null) setTyped(saved.name);
      return true;
    } catch (err) {
      const code = err instanceof ApiV1Error ? err.code : "";
      if (code === PROFILE_ERRORS.UNDER_16) {
        onProfile({ ...profile, blocked: "under_16", needs_dob: false, on: false });
        onLocked();
        setFocus({ on: "locked" });
        return false;
      }
      // A date a club held when the page was loaded, and no longer does.
      if (code === PROFILE_ERRORS.DOB_NEEDED) onProfile({ ...profile, needs_dob: true, on: false });
      setErrors(REFUSALS[code] ?? { link: "me.share.error.failed" });
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  function refuse(field: "name" | "dob", key: MessageKey) {
    setErrors({ [field]: key });
    setFocus({ on: field });
  }

  async function turnOn(confirmed: boolean) {
    if (!nameOk) return refuse("name", "me.share.error.name");
    if (profile.needs_dob) {
      if (dob === "") return refuse("dob", "register.errors.dob");
      if (!isPlausibleDob(dob)) return refuse("dob", "me.share.error.dob");
      if (consentLocked(dob) && !confirmed) {
        setErrors({});
        setConfirming(true);
        return setFocus({ on: "question" });
      }
    }
    if (await save("PUT", profile.needs_dob ? { name, dob } : { name })) setFocus({ on: "copy" });
  }

  async function rename() {
    if (!nameOk) return refuse("name", "me.share.error.name");
    if (name !== profile.name && (await save("PATCH", { name }))) {
      setNotice("me.share.name.saved");
      setFocus({ on: "name" });
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void (profile.on ? rename() : turnOn(false));
  }

  async function copy() {
    setNotice(null);
    try {
      await navigator.clipboard.writeText(address(profile.slug!));
      setNotice("me.share.copied");
    } catch {
      linkField.current?.select();
      setNotice("me.share.copyFailed");
    }
  }

  const frame = (body: ReactNode, footer?: ReactNode) => (
    <Modal title={msg("me.share.title")} onClose={onClose} closeSize="lg" closeLabel={msg("sponsors.share.close")} footer={footer}>
      {body}
    </Modal>
  );
  const errorLine = (key: MessageKey | undefined, lineId?: string) =>
    key && <p id={lineId} role="alert" className="mt-1.5 text-sm text-red-700">{msg(key)}</p>;

  if (profile.blocked !== null) {
    return frame(
      <p ref={lockedNote} tabIndex={-1} data-testid="me-share-locked" className="outline-none">
        {msg(profile.blocked === "under_16" ? "me.share.locked" : "me.share.error.noRecord")}
      </p>,
    );
  }

  if (confirming) {
    const date = fmtPublicDate(locale, "UTC", `${dob}T00:00:00Z`, { day: "numeric", month: "long", year: "numeric" });
    return frame(
      <div ref={question} tabIndex={-1} data-testid="me-share-dob-question" className="space-y-2 outline-none">
        <p className="font-semibold text-slate-800">{msg("me.share.dob.under16", { date })}</p>
        <p>{msg("me.share.dob.under16.after")}</p>
      </div>,
      <>
        <button
          type="button"
          data-testid="me-share-dob-change"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            setFocus({ on: "dob" });
          }}
          className="btn btn-ghost min-h-11 flex-1"
        >
          {msg("me.share.dob.change")}
        </button>
        <button type="button" data-testid="me-share-dob-save" disabled={busy} onClick={() => void turnOn(true)} className="btn btn-primary min-h-11 flex-1">
          {msg("me.share.dob.save")}
        </button>
      </>,
    );
  }

  const clubs = clubsPlayedAt(persons);
  const shown = (club: Club) => club.records.every((p) => consents.of(p).public_name === true);
  const renaming = profile.on && name !== profile.name;
  return frame(
    <form id={id} noValidate onSubmit={submit} aria-busy={busy} data-testid="me-share-form" className="space-y-5">
      {readOnly && <p className="rounded-lg bg-slate-100 px-3 py-2 text-slate-700">{msg("me.share.staff")}</p>}
      <div>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p id={`${id}-link`} className="font-semibold text-slate-800">{msg("me.share.link")}</p>
            <p role="status">{msg(profile.on ? "me.share.on" : "me.share.off")}</p>
          </div>
          <SlimSwitch
            checked={profile.on}
            onToggle={() => void (profile.on ? save("DELETE") : turnOn(false))}
            labelledBy={`${id}-link`}
            testId="me-share-switch"
            disabled={readOnly || busy}
          />
        </div>
        {profile.on && errorLine(errors.link)}
      </div>

      {clubs.length > 0 && !clubs.some(shown) && (
        <p data-testid="me-share-nowhere" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{msg("me.share.clubs.nowhere")}</p>
      )}

      {profile.on && profile.slug !== null && (
        <div>
          <label htmlFor={`${id}-address`} className="label">{msg("me.share.address")}</label>
          <input ref={linkField} id={`${id}-address`} data-testid="me-share-address" readOnly value={spoken(profile.slug)}
            onFocus={(e) => e.currentTarget.select()} className="input min-h-11 truncate" />
          <div className="mt-2 flex gap-2">
            <button ref={copyButton} type="button" data-testid="me-share-copy" onClick={() => void copy()} className="btn btn-primary min-h-11 flex-1">
              {msg("me.share.copy")}
            </button>
            <a href={routes.playerProfile(profile.slug)} target="_blank" rel="noopener" data-testid="me-share-preview"
              aria-label={msg("me.share.preview.aria")} className="btn btn-ghost min-h-11 flex-1">
              {msg("me.share.preview")}
            </a>
          </div>
          <p role="status" className="mt-1.5 empty:hidden">{(notice === "me.share.copied" || notice === "me.share.copyFailed") && msg(notice)}</p>
        </div>
      )}

      {!profile.on && (
        <dl className="space-y-2 rounded-lg bg-purple-50 px-3 py-2.5">
          {([["me.share.see", "me.share.see.what"], ["me.share.never", "me.share.never.what"]] as const).map(([term, what]) => (
            <div key={term}>
              <dt className="font-semibold text-slate-800">{msg(term)}</dt>
              <dd>{msg(what)}</dd>
            </div>
          ))}
        </dl>
      )}

      <div>
        <label htmlFor={`${id}-name`} className="label">{msg("me.share.name")}</label>
        <div className="flex gap-2">
          <input
            ref={nameField}
            id={`${id}-name`}
            data-testid="me-share-name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={PROFILE_NAME_MAX}
            autoComplete="name"
            disabled={readOnly}
            aria-invalid={errors.name !== undefined}
            aria-describedby={`${id}-name-help ${id}-name-error`}
            className="input min-h-11 min-w-0 flex-1"
          />
          {renaming && !readOnly && (
            <button type="submit" data-testid="me-share-name-save" disabled={busy} className="btn btn-primary min-h-11 shrink-0">
              {msg("me.share.name.save")}
            </button>
          )}
        </div>
        {errorLine(errors.name, `${id}-name-error`)}
        <p id={`${id}-name-help`} className="mt-1.5 text-xs [overflow-wrap:anywhere]">
          {profile.slug !== null
            ? msg("me.share.address.same", { address: spoken(profile.slug) })
            : made
              ? msg("me.share.address.for", { address: spoken(made.needsEnding ? `${made.base}-…` : made.base) })
              : msg("me.share.name.first")}
        </p>
        <p role="status" className="mt-1.5 empty:hidden">{notice === "me.share.name.saved" && msg(notice)}</p>
      </div>

      {profile.needs_dob && (
        <div>
          <label htmlFor={`${id}-dob`} className="label">{msg("register.who.dob.label")}</label>
          <input
            ref={dobField}
            id={`${id}-dob`}
            data-testid="me-share-dob"
            type="date"
            value={dob}
            onChange={(e) => setDob(e.target.value)}
            autoComplete="bday"
            disabled={readOnly}
            aria-invalid={errors.dob !== undefined}
            aria-describedby={`${id}-dob-help ${id}-dob-error`}
            className="input min-h-11"
          />
          {errorLine(errors.dob, `${id}-dob-error`)}
          <p id={`${id}-dob-help`} className="mt-1.5 text-xs">{msg("me.share.dob.why")}</p>
        </div>
      )}

      {clubs.length > 0 && (
        <section aria-labelledby={`${id}-clubs`}>
          <h4 id={`${id}-clubs`} className="font-semibold text-slate-800">{msg("me.consent.name")}</h4>
          <p className="mt-0.5 text-xs">{msg("me.share.clubs.line")}</p>
          <ul className="mt-2 divide-y divide-purple-100 rounded-lg border border-purple-100 px-3">
            {clubs.map((club) => (
              <li key={club.id} className="py-2">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <p id={`${id}-club-${club.id}`} className="font-medium text-slate-800">{club.name}</p>
                    <p className="text-xs">{msg("me.share.clubs.listedAs", { name: club.records.map((p) => p.full_name).join(", ") })}</p>
                  </div>
                  <SlimSwitch
                    checked={shown(club)}
                    onToggle={() => consents.set(club.records.map((p) => p.id), "public_name", !shown(club))}
                    labelledBy={`${id}-clubs ${id}-club-${club.id}`}
                    testId={`me-share-club-${club.id}`}
                    disabled={readOnly}
                  />
                </div>
                {club.records.some((p) => consents.errors[p.id]) && errorLine("me.share.error.failed")}
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>,
    !profile.on && (
      <div className="w-full">
        <div className="mb-2 empty:hidden">{errorLine(errors.link)}</div>
        <button type="submit" form={id} data-testid="me-share-turn-on" disabled={readOnly || busy} className="btn btn-primary min-h-11 w-full">
          {msg("me.share.turnOn")}
        </button>
      </div>
    ),
  );
}

interface Club {
  id: string;
  name: string;
  records: MyPerson[];
}

/** The clubs the player's profile can hold, each with every player record they have there: the profile leaves a club out while one of
 *  those hides its name (usecases/player-profile-career.ts). A quick match belongs to no club. */
function clubsPlayedAt(persons: readonly MyPerson[]): Club[] {
  const clubs = new Map<string, Club>();
  for (const p of persons) {
    if (!isPlayerRecord(p) || p.org_id === QUICK_MATCH_SYSTEM_ORG_ID) continue;
    const club = clubs.get(p.org_id) ?? { id: p.org_id, name: p.org_name, records: [] };
    club.records.push(p);
    clubs.set(p.org_id, club);
  }
  return [...clubs.values()];
}
