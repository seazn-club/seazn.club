// Which entries a scoring link may void BESIDES its own (a link always voids what it recorded itself, doc 13 §7). ONE rule, read by both
// sides: the append gate refuses by it (scoring.ts) and the ledger read marks entries by it (fixtures.ts `listEvents`,
// `screen_entry_voidable`), so the pad offers exactly what the server takes.
import "server-only";
import type { AuthCtx } from "@/server/api-v1/auth";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";

/** A quick match guest's own link (`ensureGuestDeviceLink`): a device link in the quick match system org that did NOT come off a
 *  court screen. `=== false`, not falsy: a device-link ctx without the field is no guest (fail closed). */
export function isQuickMatchGuestLink(auth: AuthCtx): boolean {
  return auth.via === "device_link" && auth.orgId === QUICK_MATCH_SYSTEM_ORG_ID && auth.deviceLinkFromScreen === false;
}

/** May `auth` void an entry a court screen's scan recorded on this match, though it did not record it? Only the quick match's guest
 *  (task 10 re-review, owner 2026-12-07): the scan dies with the result, so a wrong deciding point from it would otherwise be
 *  permanent, and the quick match has no organiser. */
export function mayVoidScreenEntry(auth: AuthCtx, fromScreen: boolean): boolean {
  return fromScreen && isQuickMatchGuestLink(auth);
}
