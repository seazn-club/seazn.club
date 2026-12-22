// How a player's record reads in words. The person form, a player's own page, the list and the merge comparison all say it the same way.
import { fmtPublicDate, UTC } from "@/lib/format";
import type { MessageKey } from "@/lib/messages";

type Say = (key: MessageKey) => string;

const GENDER_LABEL: Record<string, MessageKey> = {
  m: "register.who.gender.m",
  f: "register.who.gender.f",
  x: "register.who.gender.x",
};

/** A stored gender as a word; one this app does not know (an import wrote it) as it is; none as "". */
export function genderWord(gender: string | null, say: Say): string {
  if (!gender) return "";
  return GENDER_LABEL[gender] ? say(GENDER_LABEL[gender]) : gender;
}

/** A date of birth in the reader's language: "4 Feb 2001"; none as "". It is a calendar day, not an instant: no zone may move it. */
export function birthDate(dob: string | null, locale: string): string {
  return dob ? fmtPublicDate(locale, UTC, dob, { day: "numeric", month: "short", year: "numeric" }) : "";
}

/** The line that tells two players of one name apart: date of birth, gender, player ID. "" when nothing of it is known. */
export function recordLine(person: { dob: string | null; gender: string | null; external_ref: string | null }, locale: string, say: Say): string {
  return [birthDate(person.dob, locale), genderWord(person.gender, say), person.external_ref].filter(Boolean).join(" · ");
}
