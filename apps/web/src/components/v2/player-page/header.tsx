// The top of a player's page: who they are and what the public sees of them. What an editor can do with them is passed in as children.
import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { birthDate, genderWord } from "@/lib/person-words";
import type { PersonRow } from "@/server/usecases/persons";

type Details = Pick<PersonRow, "dob" | "gender" | "consent" | "external_ref">;

/** What is kept about a person, and what the public sees of them, as a label's key and its value in words. */
export function personFacts(person: Details, locale: Locale, ui: Dict): [label: string, value: string][] {
  const consent = (person.consent ?? {}) as { public_name?: boolean; public_photo?: boolean };
  const shown = (on: boolean | undefined) => t(ui, on ? "persons.dupes.consent.on" : "persons.dupes.consent.off");
  const none = t(ui, "persons.dupes.value.none");
  return [
    ["persons.dupes.field.dob", birthDate(person.dob, locale) || none],
    ["persons.dupes.field.gender", genderWord(person.gender, (key) => t(ui, key)) || none],
    ["persons.form.ref", person.external_ref || none],
    ["persons.page.publicName", shown(consent.public_name)],
    ["persons.page.publicPhoto", shown(consent.public_photo)],
  ];
}

export function PlayerHeader({
  person,
  storageBase,
  locale,
  ui,
  children,
}: {
  person: Details & Pick<PersonRow, "full_name" | "photo_path" | "user_id" | "claim_pending">;
  storageBase: string;
  locale: Locale;
  ui: Dict;
  children?: ReactNode;
}) {
  const facts: [label: string, value: string][] = [
    ...personFacts(person, locale, ui),
    ["persons.dupes.field.account", t(ui, person.user_id ? "claim.claimed" : person.claim_pending ? "claim.invited" : "persons.page.notLinked")],
  ];
  return (
    <div className="card p-4 sm:p-6">
      <div className="flex items-center gap-4">
        {person.photo_path ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${storageBase}/${person.photo_path}`} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover sm:h-20 sm:w-20" />
        ) : (
          <span
            aria-hidden
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-purple-50 text-xl font-semibold text-purple-700 sm:h-20 sm:w-20 sm:text-2xl"
          >
            {person.full_name.charAt(0).toUpperCase()}
          </span>
        )}
        <h1 className="page-title min-w-0 [overflow-wrap:anywhere]">{person.full_name}</h1>
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-slate-500">{t(ui, label)}</dt>
            <dd className="mt-0.5 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  );
}
