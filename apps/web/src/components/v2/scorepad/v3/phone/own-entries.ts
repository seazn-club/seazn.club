"use client";

// Which entries this scorer recorded, remembered on the device so Undo still works after a reload. The pipeline's own set starts
// empty on every mount and marks again only what is still in the queue. `voidableIds` (pad-host.tsx) is not the answer: it also
// holds entries made on a court screen, which this scorer did not record.
//
// Kept per match AND per identity: the device link's id, or the signed-in user's. Never the link's token.
import { useEffect, useMemo } from "react";
import { readLocalStorageItem, useLocalStorageItem, writeLocalStorageItem } from "@/lib/use-client-snapshot";
import type { OwnIdentity } from "../../types";

/** Undo goes back one entry per tap, so this is more taps than anybody makes. About 4 KB a match. */
export const OWN_ENTRIES_MAX = 100;

/** `null` when nobody is there to remember them for. */
export function ownEntriesKey(fixtureId: string, identity: OwnIdentity): string | null {
  if (identity.deviceLinkId !== null) return `seazn.pad.own.${fixtureId}.link.${identity.deviceLinkId}`;
  if (identity.recordedBy !== null) return `seazn.pad.own.${fixtureId}.user.${identity.recordedBy}`;
  return null;
}

/** The stored ids. Anything this file did not write is an empty memory: Undo then waits for this scorer's next tap. */
function parseOwnEntries(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((id) => typeof id === "string") ? value : [];
  } catch {
    return [];
  }
}

/**
 * What to store now, oldest first. An entry changes its id once: it is queued under a key of its own, and the ledger takes the
 * server's id when the answer comes. The pipeline marks both as its own, so an own id that is no longer in the ledger is the old
 * one (or a held tap that was dropped) and is forgotten. An id that is only remembered stays: the ledger may still be loading.
 */
function nextOwnEntries(remembered: readonly string[], events: readonly { id: string }[], own: ReadonlySet<string>): string[] {
  const inLedger = new Set(events.map((event) => event.id));
  const known = new Set(remembered);
  const waiting = remembered.filter((id) => !inLedger.has(id) && !own.has(id));
  const present = events.map((event) => event.id).filter((id) => own.has(id) || known.has(id));
  return [...waiting, ...present].slice(-OWN_ENTRIES_MAX);
}

/** Written by the page around the pad too, on this very phone. The start is in every match. */
const PAGE_WRITES: ReadonlySet<string> = new Set(["core.start", "core.void", "core.forfeit", "core.abandon", "core.settle", "core.finalize"]);

/**
 * Has another device recorded something in this match? Taken back or not: it is there. `own`: this scorer's entries, with those from before a reload.
 * Asked of the newest entries, as many as are remembered: an older one can be this scorer's own and forgotten.
 */
export function othersHaveWritten(events: readonly { id: string; type: string }[], own: ReadonlySet<string>): boolean {
  return events.slice(-OWN_ENTRIES_MAX).some(({ id, type }) => !own.has(id) && !PAGE_WRITES.has(type));
}

/** What this device remembers under `storageKey`, for a page around the pad: it has no pipeline of its own to ask. */
export function useRememberedEntries(storageKey: string | null): readonly string[] {
  const raw = useLocalStorageItem(storageKey);
  return useMemo(() => parseOwnEntries(raw), [raw]);
}

/** This scorer's entries: what the pipeline knows, and what the device remembers under `storageKey` (`null`: nothing). */
export function useOwnEntries(
  storageKey: string | null,
  events: readonly { id: string }[],
  ownEventIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const raw = useLocalStorageItem(storageKey);
  useEffect(() => {
    if (storageKey === null) return;
    // Read here and not from the render: another tab may have written since.
    const stored = readLocalStorageItem(storageKey);
    const next = nextOwnEntries(parseOwnEntries(stored), events, ownEventIds);
    if (next.length === 0 && stored === null) return;
    const value = JSON.stringify(next);
    if (value !== stored) writeLocalStorageItem(storageKey, value);
  }, [storageKey, events, ownEventIds]);
  return useMemo(() => {
    const remembered = parseOwnEntries(raw);
    return remembered.length === 0 ? ownEventIds : new Set([...remembered, ...ownEventIds]);
  }, [raw, ownEventIds]);
}
