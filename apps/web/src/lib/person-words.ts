// How a player's record reads in words. The person form, a player's own page, the list and the merge comparison all say it the same way.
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

/** The line that tells two players of one name apart: date of birth, gender, player ID. "" when nothing of it is known. */
export function recordLine(person: { dob: string | null; gender: string | null; external_ref: string | null }, say: Say): string {
  return [person.dob, genderWord(person.gender, say), person.external_ref].filter(Boolean).join(" · ");
}
