"use client";
// The player's choices of what each club shows about them. Held once for the page, because two places draw the same switch: the
// Settings tab's card (consent-card.tsx) and the share panel (profile-share-panel.tsx).
import { createContext, useCallback, useRef, useState } from "react";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import type { ConsentPerson } from "./consent-card";

export type ConsentKey = "public_name" | "public_photo";
type Choices = ConsentPerson["consent"];

export interface Consents {
  of: (person: Pick<ConsentPerson, "id" | "consent">) => Choices;
  /** By record: why its last change was not saved, in the server's words, or "" where no answer came. */
  errors: Readonly<Record<string, string | null>>;
  /** A record whose last change is still being saved keeps that one. */
  set: (personIds: readonly string[], key: ConsentKey, value: boolean) => void;
  /** Take the choices from the server again. Null where it could not be reached. */
  read: () => Promise<Readonly<Record<string, Choices>> | null>;
}

export function useConsents(): Consents {
  /** What the server last said, over what the page was loaded with. */
  const [stored, setStored] = useState<Record<string, Choices>>({});
  /** What is being saved, drawn before its answer. */
  const [asked, setAsked] = useState<Record<string, Choices>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const saving = useRef(new Set<string>());
  /** Moves when a save starts and when it ends: an answer read across one may be older than it. */
  const moves = useRef(0);

  const read = useCallback(async () => {
    for (;;) {
      const before = moves.current;
      const persons = await apiV1<ConsentPerson[] | undefined>("/api/v1/me/persons").catch(() => undefined);
      if (!Array.isArray(persons)) return null;
      if (moves.current !== before) continue;
      const now = Object.fromEntries(persons.map((p) => [p.id, p.consent]));
      setStored(now);
      return now;
    }
  }, []);

  async function setOne(id: string, key: ConsentKey, value: boolean) {
    if (saving.current.has(id)) return;
    saving.current.add(id);
    moves.current++;
    setAsked((s) => ({ ...s, [id]: { [key]: value } }));
    setErrors((s) => ({ ...s, [id]: null }));
    try {
      const person = await apiV1<ConsentPerson | undefined>(`/api/v1/me/persons/${id}/consent`, { method: "PATCH", json: { [key]: value } });
      if (!person?.consent) throw new TypeError("the answer was cut off");
      setStored((s) => ({ ...s, [id]: person.consent }));
    } catch (err) {
      const refused = err instanceof ApiV1Error && err.status < 500;
      // With no answer it may have been saved all the same, so what is stored is read.
      const now = refused ? null : await read();
      if (now === null || (now[id]?.[key] === true) !== value) setErrors((s) => ({ ...s, [id]: refused ? err.message : "" }));
    } finally {
      saving.current.delete(id);
      moves.current++;
      setAsked((s) => ({ ...s, [id]: {} }));
    }
  }

  return {
    of: (person) => ({ ...(stored[person.id] ?? person.consent), ...asked[person.id] }),
    errors,
    set: (ids, key, value) => ids.forEach((id) => void setOne(id, key, value)),
    read,
  };
}

export const ConsentsContext = createContext<Consents | null>(null);
