"use client";
// Per-sport overlay T4 (R57, owner 2026-11-30): the overlay page downloads every on-stream sponsor's logo when the
// stream starts, and again when `sponsors_changed` adds one — so no image downloads mid-stream and no card airs with a
// blank logo. The core calls it with `faces.plan` (the LAST GOOD plan, round 12), so a read whose plan fell back
// neither drops a held logo nor asks for one again.
import { useEffect, useRef } from "react";
import type { SponsorPlan } from "@/lib/sponsor-plan";

/** The logo URLs to hold: each TICKED card's (`onStream === true`; `plan.cards` also carries an unticked card an airing
 *  still names) that has one, once each, in `plan.cards` order. A logo-less card draws its letter plate: nothing to
 *  fetch. */
export function preloadLogoUrls(plan: SponsorPlan): string[] {
  const urls: string[] = [];
  for (const c of plan?.cards ?? []) {
    if (c.onStream !== true || c.logoUrl === null || c.logoUrl === "") continue;
    if (!urls.includes(c.logoUrl)) urls.push(c.logoUrl);
  }
  return urls;
}

/** For each logo URL not already held: one `Image`, its `src` set, `decode()` asked for, and the element kept for the
 *  page's life — never dropped, never requested twice (the browser's cache then serves every card that draws it). */
export function useSponsorLogoPreload(plan: SponsorPlan): void {
  // `held` alone makes "never dropped, never requested twice" true, so the `includes` dedupe and the core's `faces.plan` are equivalent mutants (T4 review m3).
  const held = useRef<Map<string, HTMLImageElement>>(new Map());
  const urls = preloadLogoUrls(plan);
  const key = urls.join("\n");
  useEffect(() => {
    if (typeof Image === "undefined") return;
    for (const url of key === "" ? [] : key.split("\n")) {
      if (held.current.has(url)) continue;
      const img = new Image();
      img.src = url;
      // A logo that fails to decode still draws as the card's own <img> would; the preload only warms the cache.
      void img.decode?.().catch(() => {});
      held.current.set(url, img);
    }
  }, [key]);
}
