"use client";
// URL beats cookie (v3/01 §2): /o pages authorise from the path, but the
// seazn_org cookie still backs legacy redirects and org-less API routes.
// Server Components can't set cookies (Next 16), so the org layout renders
// this sync: it posts the path org when the cookie org differs, and again
// each time the reader comes back to the window, because a page of another
// org, open in another tab, can have set the cookie meanwhile.
import { useEffect } from "react";

/** A failed one says nothing: the next return to the window tries again. */
function tell(orgId: string): void {
  fetch("/api/orgs/active", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ org_id: orgId }),
  }).catch(() => {});
}

export function ActiveOrgSync({ orgId, stale }: { orgId: string; stale: boolean }) {
  useEffect(() => {
    if (stale) tell(orgId);
  }, [orgId, stale]);

  useEffect(() => {
    // Coming back to a tab fires `visibilitychange` and `focus`: whichever is first counts, and the other finds the reader here.
    let away = document.visibilityState === "hidden";
    const leave = () => {
      away = true;
    };
    const comeBack = () => {
      if (!away) return;
      away = false;
      tell(orgId);
    };
    const turn = () => (document.visibilityState === "hidden" ? leave() : comeBack());
    window.addEventListener("blur", leave);
    window.addEventListener("focus", comeBack);
    document.addEventListener("visibilitychange", turn);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", comeBack);
      document.removeEventListener("visibilitychange", turn);
    };
  }, [orgId]);
  return null;
}
