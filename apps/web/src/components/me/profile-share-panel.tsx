"use client";
// The share panel (spec 2026-12-22 player home, Part 2; mockup php01, section 3): the public profile's link, on or off, the name on the
// page, and each club's own "Show my name publicly". A sheet on a phone and a dialog above it (the house `Modal`).
//
// The name comes before the link, because the address is made from it once and never changes. A date of birth is asked for once, where no
// club has one. A date under 16 is confirmed first: the server keeps it, and from then on only an organiser can correct it.
//
// It draws the stored state it is handed, and where that is not known (`Standing`) it says so, and changes nothing until it is.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { slimSwitch as SlimSwitch } from "@/components/sponsors/slim-switch";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { fmtPublicDate } from "@/lib/format";
import { consentLocked } from "@/lib/guardian";
import type { MessageKey } from "@/lib/messages";
import { profileAddress } from "@/lib/player-profile";
import { isProfileName, PROFILE_ERRORS, PROFILE_NAME_MAX } from "@/lib/player-profile-constants";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { isPlausibleDob } from "@/lib/registration-rules";
import { routes } from "@/lib/routes";
import { useOrigin } from "@/lib/use-client-snapshot";
import type { MyPerson } from "@/server/usecases/me";
import type { MyPlayerProfile } from "@/server/usecases/player-profile";
import type { Consents } from "./consents";
import { isPlayerRecord } from "./me-tabs-model";

/** What is drawn is what is stored; or that is being asked; or it could not be reached. */
export type Standing = "known" | "checking" | "unknown";

/** Whether the link is on, in the words used wherever that is said. */
export function linkSays({ on, switched_on }: Pick<MyPlayerProfile, "on" | "switched_on">, standing: Standing): MessageKey {
  if (standing !== "known") return standing === "checking" ? "me.share.checking" : "me.share.unknown";
  if (on) return "me.share.on";
  return switched_on ? "me.share.closed" : "me.share.off";
}

type Change = { name?: string; replaces?: string | null; dob?: string };

/** Whether what is stored is what was asked for, for when the answer itself was lost. */
const DONE: Readonly<Record<"PUT" | "PATCH" | "DELETE", (now: MyPlayerProfile, asked: Change) => boolean>> = {
  PUT: (now) => now.on,
  PATCH: (now, asked) => now.name === asked.name,
  DELETE: (now) => !now.switched_on,
};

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
  standing: Standing;
  /** Every record the account has claimed; the panel picks the clubs it plays at. */
  persons: MyPerson[];
  consents: Consents;
  /** A staff view of the account. */
  readOnly: boolean;
  onProfile: (profile: MyPlayerProfile) => void;
  /** Ask for what is stored again. Null where it could not be reached. */
  onRead: () => Promise<MyPlayerProfile | null>;
  /** The date given locked the account's public settings, not only this panel's. */
  onLocked: () => void;
  onClose: () => void;
}

export function ProfileSharePanel({ profile, standing, persons, consents, readOnly, onProfile, onRead, onLocked, onClose }: ProfileSharePanelProps) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const origin = useOrigin();
  const id = useId();
  /** Null until they type: the field shows the stored name, also one that was changed somewhere else. */
  const [typed, setTyped] = useState<string | null>(null);
  const [dob, setDob] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  // Two presses can come before one render.
  const inFlight = useRef(false);
  const linkField = useRef<HTMLInputElement>(null);
  const known = standing === "known";
  /** Shown as such, not `disabled`: a browser takes focus off a disabled button, and here that is out of the dialog. */
  const waiting = busy || !known;

  const [focus, setFocus] = useState<{ on: "name" | "dob" | "question" | "copy" | "locked" } | null>(null);
  useEffect(() => {
    if (focus !== null) document.getElementById(`${id}-${focus.on}`)?.focus();
  }, [focus, id]);
  // A step can take away what was pressed (the "Turn on link" button once it is on), and focus would fall to the page behind.
  useEffect(() => {
    const at = document.activeElement;
    if (at !== null && at !== document.body && at.id !== `${id}-status`) return;
    for (const part of ["locked", "switch", "status"]) {
      const next = document.getElementById(`${id}-${part}`);
      if (next !== null) return next.focus();
    }
  }, [id, busy, standing, confirming, profile]);

  const shownName = typed ?? profile.name ?? profile.suggested_name ?? "";
  const name = shownName.trim();
  const nameOk = isProfileName(name);
  const address = (slug: string) => `${origin}${routes.playerProfile(slug)}`;
  /** As people say it. */
  const spoken = (slug: string) => address(slug).replace(/^https?:\/\//, "");
  const made = nameOk ? profileAddress(name) : null;

  /** What is stored now, or null where it was not saved: the panel says why. */
  async function save(method: keyof typeof DONE, asked: Change = {}): Promise<MyPlayerProfile | null> {
    if (inFlight.current || readOnly || !known) return null;
    inFlight.current = true;
    setBusy(true);
    setErrors({});
    setNotice(null);
    try {
      const json = method === "DELETE" ? undefined : asked;
      const answer = await apiV1<MyPlayerProfile | undefined>("/api/v1/me/player-profile", { method, json }).catch((err: unknown) => {
        if (err instanceof ApiV1Error && (err.code === PROFILE_ERRORS.UNDER_16 || err.code in REFUSALS)) throw err;
        return undefined;
      });
      if (answer !== undefined) onProfile(answer);
      // No answer, or half of one: it may have been saved all the same, so what is stored says.
      const now = answer ?? (await onRead());
      if (now === null) return null;
      if (answer === undefined && !DONE[method](now, asked)) {
        setErrors({ link: "me.share.error.failed" });
        return null;
      }
      setTyped(null);
      return now;
    } catch (err) {
      const { code } = err as ApiV1Error;
      if (code === PROFILE_ERRORS.UNDER_16) {
        // A date just given turned it off; one a club gave did not.
        onProfile({ ...profile, blocked: "under_16", needs_dob: false, on: false, switched_on: profile.switched_on && asked.dob === undefined });
        onLocked();
        setFocus({ on: "locked" });
        return null;
      }
      // A date a club held when the page was loaded, and no longer does.
      if (code === PROFILE_ERRORS.DOB_NEEDED) onProfile({ ...profile, needs_dob: true, on: false });
      const says = REFUSALS[code]!;
      setErrors(says);
      if (says.dob) {
        setConfirming(false); // The field is behind the question.
        setFocus({ on: "dob" });
      }
      return null;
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
    // `replaces`: a name chosen somewhere else since is kept, not written over by the one this page offers.
    const now = await save("PUT", { name, replaces: profile.name, ...(profile.needs_dob && { dob }) });
    if (now === null) return;
    if (now.name !== name) setNotice("me.share.name.kept");
    setFocus({ on: "copy" });
  }

  async function rename() {
    if (!nameOk) return refuse("name", "me.share.error.name");
    if (name !== profile.name && (await save("PATCH", { name })) !== null) {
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

  const staffNote = readOnly && <p className="rounded-lg bg-slate-100 px-3 py-2 text-slate-700">{msg("me.share.staff")}</p>;
  /** As wide as a switch, so nothing moves when it is drawn. */
  const noSwitch = <span aria-hidden className="h-11 w-14 shrink-0" />;
  const link = (
    <div>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p id={`${id}-link`} className="font-semibold text-slate-800">{msg("me.share.link")}</p>
          <p id={`${id}-status`} role="status" tabIndex={-1} className="outline-none">{msg(linkSays(profile, standing))}</p>
        </div>
        {known && (
          // The player's own switch: on while a date of birth keeps the page closed, so it can be turned off then too.
          <SlimSwitch
            id={`${id}-switch`}
            checked={profile.switched_on}
            onToggle={() => void (profile.switched_on ? save("DELETE") : turnOn(false))}
            labelledBy={`${id}-link`}
            testId="me-share-switch"
            disabled={readOnly}
          />
        )}
        {standing === "checking" && noSwitch}
        {standing === "unknown" && (
          <button type="button" data-testid="me-share-retry" onClick={() => void onRead()} className="btn btn-ghost min-h-11 shrink-0">
            {msg("routeError.retry")}
          </button>
        )}
      </div>
      {profile.switched_on && errorLine(errors.link)}
    </div>
  );

  if (profile.blocked !== null) {
    return frame(
      <div className="space-y-5">
        {staffNote}
        <p id={`${id}-locked`} tabIndex={-1} data-testid="me-share-locked" className="outline-none">
          {msg(profile.blocked === "under_16" ? "me.share.locked" : "me.share.error.noRecord")}
        </p>
        {profile.switched_on && link}
      </div>,
    );
  }

  if (confirming && standing !== "unknown") {
    const date = fmtPublicDate(locale, "UTC", `${dob}T00:00:00Z`, { day: "numeric", month: "long", year: "numeric" });
    return frame(
      <div id={`${id}-question`} tabIndex={-1} data-testid="me-share-dob-question" className="space-y-2 outline-none">
        <p className="font-semibold text-slate-800">{msg("me.share.dob.under16", { date })}</p>
        <p>{msg("me.share.dob.under16.after")}</p>
      </div>,
      <>
        <button
          type="button"
          data-testid="me-share-dob-change"
          aria-disabled={busy}
          onClick={() => {
            if (busy) return;
            setConfirming(false);
            setFocus({ on: "dob" });
          }}
          className="btn btn-ghost min-h-11 flex-1"
        >
          {msg("me.share.dob.change")}
        </button>
        <button type="button" data-testid="me-share-dob-save" aria-disabled={waiting} onClick={() => void turnOn(true)}
          className="btn btn-primary min-h-11 flex-1 aria-disabled:opacity-50">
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
      {staffNote}
      {link}

      {standing !== "unknown" && clubs.length > 0 && !clubs.some(shown) && (
        <p data-testid="me-share-nowhere" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">{msg("me.share.clubs.nowhere")}</p>
      )}

      {profile.on && profile.slug !== null && (
        <div>
          <label htmlFor={`${id}-address`} className="label">{msg("me.share.address")}</label>
          <input ref={linkField} id={`${id}-address`} data-testid="me-share-address" readOnly value={spoken(profile.slug)}
            onFocus={(e) => e.currentTarget.select()} className="input min-h-11 truncate" />
          <div className="mt-2 flex gap-2">
            <button id={`${id}-copy`} type="button" data-testid="me-share-copy" onClick={() => void copy()} className="btn btn-primary min-h-11 flex-1">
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
            id={`${id}-name`}
            data-testid="me-share-name"
            value={shownName}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={PROFILE_NAME_MAX}
            autoComplete="name"
            disabled={readOnly}
            aria-invalid={errors.name !== undefined}
            aria-describedby={`${id}-name-help ${id}-name-error`}
            className="input min-h-11 min-w-0 flex-1"
          />
          {renaming && !readOnly && (
            <button type="submit" data-testid="me-share-name-save" aria-disabled={waiting} className="btn btn-primary min-h-11 shrink-0 aria-disabled:opacity-50">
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
        <p role="status" className="mt-1.5 empty:hidden">{(notice === "me.share.name.saved" || notice === "me.share.name.kept") && msg(notice)}</p>
      </div>

      {profile.needs_dob && (
        <div>
          <label htmlFor={`${id}-dob`} className="label">{msg("register.who.dob.label")}</label>
          <input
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
                  {known ? (
                    <SlimSwitch
                      checked={shown(club)}
                      onToggle={() => consents.set(club.records.map((p) => p.id), "public_name", !shown(club))}
                      labelledBy={`${id}-clubs ${id}-club-${club.id}`}
                      testId={`me-share-club-${club.id}`}
                      disabled={readOnly}
                    />
                  ) : (
                    noSwitch
                  )}
                </div>
                {club.records.some((p) => (consents.errors[p.id] ?? null) !== null) && errorLine("me.share.error.failed")}
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>,
    !profile.on && (
      <div className="w-full">
        <div className="mb-2 empty:hidden">{!profile.switched_on && errorLine(errors.link)}</div>
        <button type="submit" form={id} data-testid="me-share-turn-on" disabled={readOnly} aria-disabled={waiting} className="btn btn-primary min-h-11 w-full aria-disabled:opacity-50">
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
