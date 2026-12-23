"use client";
// The player's choices of what each club shows about them. Held once for the page, because two places draw the same switch: the
// Settings tab's card (consent-card.tsx) and the share panel (profile-share-panel.tsx).
import { createContext, useState } from "react";
import { apiV1 } from "@/lib/client-v1";
import type { ConsentPerson } from "./consent-card";

export type ConsentKey = "public_name" | "public_photo";

export interface Consents {
  of: (person: Pick<ConsentPerson, "id" | "consent">) => ConsentPerson["consent"];
  /** By record: what the server said to the last change it refused. */
  errors: Readonly<Record<string, string | null>>;
  set: (personIds: readonly string[], key: ConsentKey, value: boolean) => void;
}

export function useConsents(): Consents {
  /** Over what the page was loaded with. */
  const [changed, setChanged] = useState<Record<string, ConsentPerson["consent"]>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  async function setOne(id: string, key: ConsentKey, value: boolean) {
    setChanged((s) => ({ ...s, [id]: { ...s[id], [key]: value } }));
    setErrors((s) => ({ ...s, [id]: null }));
    try {
      await apiV1(`/api/v1/me/persons/${id}/consent`, { method: "PATCH", json: { [key]: value } });
    } catch (err) {
      setChanged((s) => ({ ...s, [id]: { ...s[id], [key]: !value } }));
      setErrors((s) => ({ ...s, [id]: err instanceof Error ? err.message : "Failed" }));
    }
  }

  return {
    of: (person) => ({ ...person.consent, ...changed[person.id] }),
    errors,
    set: (ids, key, value) => ids.forEach((id) => void setOne(id, key, value)),
  };
}

export const ConsentsContext = createContext<Consents | null>(null);
