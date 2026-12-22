"use client";
import { useSyncExternalStore } from "react";
import { CONSENT_CHANGED_EVENT, analyticsConsented } from "@/lib/consent";
import { subscribeToStorage } from "@/lib/use-client-snapshot";

/** This tab's choice arrives as our own event, another tab's as a `storage` event. */
function subscribe(onChange: () => void): () => void {
  const stopStorage = subscribeToStorage(onChange);
  window.addEventListener(CONSENT_CHANGED_EVENT, onChange);
  return () => {
    stopStorage();
    window.removeEventListener(CONSENT_CHANGED_EVENT, onChange);
  };
}
const unknownOnServer = () => false;

/** Whether the visitor's analytics consent stands now, live: for an event that must wait for the Accept instead of being lost
 *  to it. `false` on the server and during hydration. */
export function useAnalyticsConsent(): boolean {
  return useSyncExternalStore(subscribe, analyticsConsented, unknownOnServer);
}
