"use client";

// The kit's one shared state: the affiliate's pasted referral link and the audience they are writing to. The link field (hero), the
// chips and pitch (who buys), the posts and the share images all read it, so the page keeps it in one provider and each island is a
// small client component beneath it. Everything else on the page is a server component.
//
// THE LINK NEVER LEAVES THE BROWSER. It lives in localStorage (and, where that is blocked, in memory for the visit) and nothing in this
// folder sends it anywhere: no fetch, no form action, no beacon (kit-islands.test.ts reads the sources to hold that). The values are
// read through useSyncExternalStore with the defaults as the server snapshot, so the server markup and the first client render agree and
// the saved values arrive right after hydration without an effect.
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { DEFAULT_AUDIENCE, isAudience, type Audience } from "@/lib/affiliate-kit-audience";
import { normaliseLink } from "@/lib/affiliate-kit-posts";

export const KIT_LINK_STORAGE_KEY = "seazn-kit-link";
export const KIT_AUDIENCE_STORAGE_KEY = "seazn-kit-audience";

/** localStorage that never throws: a private window or a blocked store keeps the value in memory for the visit instead. */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const store = {
  get(key: string): string {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved !== null) return saved;
    } catch {
      /* blocked: fall back to what this visit kept */
    }
    return memory.get(key) ?? "";
  },
  set(key: string, value: string): void {
    if (value) memory.set(key, value);
    else memory.delete(key);
    try {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    } catch {
      /* private mode: the value stays in memory */
    }
    listeners.forEach((notify) => notify());
  },
};

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  window.addEventListener("storage", notify); // another tab saved a link
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}
const useStored = (key: string): string =>
  useSyncExternalStore(
    subscribe,
    () => store.get(key),
    () => "",
  );

interface KitState {
  /** The saved referral link, or "" while none is set. */
  link: string;
  audience: Audience;
  setAudience: (next: Audience) => void;
  /** Validate and save a pasted link; returns the address as saved, or null (and saves nothing) when it is not a web link.
   *  An empty string clears the link and returns "". */
  saveLink: (raw: string) => string | null;
}

const KitContext = createContext<KitState | null>(null);

export function KitProvider({ children }: { children: ReactNode }) {
  const savedLink = useStored(KIT_LINK_STORAGE_KEY);
  const savedAudience = useStored(KIT_AUDIENCE_STORAGE_KEY);

  // What was stored is checked again on the way out: a value another script or an older build left behind is never trusted.
  const checked = normaliseLink(savedLink);
  const link = checked.ok ? checked.value : "";
  const audience = isAudience(savedAudience) ? savedAudience : DEFAULT_AUDIENCE;

  const setAudience = useCallback((next: Audience) => {
    store.set(KIT_AUDIENCE_STORAGE_KEY, next);
  }, []);

  const saveLink = useCallback((raw: string) => {
    const result = normaliseLink(raw);
    if (!result.ok) return null;
    store.set(KIT_LINK_STORAGE_KEY, result.value);
    return result.value;
  }, []);

  const value = useMemo(() => ({ link, audience, setAudience, saveLink }), [link, audience, setAudience, saveLink]);
  return <KitContext.Provider value={value}>{children}</KitContext.Provider>;
}

export function useKit(): KitState {
  const ctx = useContext(KitContext);
  if (!ctx) throw new Error("useKit must be used inside <KitProvider>");
  return ctx;
}
