"use client";
// URL beats cookie (v3/01 §2): /o pages authorise from the path, but the
// seazn_org cookie still backs legacy redirects and org-less API routes.
// Server Components can't set cookies (Next 16), so the org layout renders
// this sync: it posts the path org when the cookie org differs, and again
// each time the reader comes back to the window, because a page of another
// org, open in another tab, can have set the cookie meanwhile. Only the page
// the reader is on posts: a schedule board reads itself again every minute,
// also in a tab behind.
import { useEffect, useRef } from "react";

/** A failed one says nothing: the next return to the window tries again. */
function tell(orgId: string): void {
  fetch("/api/orgs/active", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ org_id: orgId }),
  }).catch(() => {});
}

export function ActiveOrgSync({ orgId, stale }: { orgId: string; stale: boolean }) {
  // The reader is elsewhere: the tab is behind another one, or its window lost the focus. Not `document.hasFocus()`, which is also false on
  // a page that has just loaded in front of them while the address bar has the keyboard.
  const away = useRef(false);

  useEffect(() => {
    if (document.visibilityState === "hidden") away.current = true;
    const leave = () => {
      away.current = true;
    };
    // Coming back to a tab fires `visibilitychange` and `focus`: whichever is first counts, and the other finds the reader here.
    const comeBack = () => {
      if (!away.current) return;
      away.current = false;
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

  // After the effect above, so that a page opened in a tab behind knows that it is.
  useEffect(() => {
    if (stale && !away.current) tell(orgId);
  }, [orgId, stale]);
  return null;
}
