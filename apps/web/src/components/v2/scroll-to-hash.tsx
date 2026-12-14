"use client";

// The division page's body sits behind a Suspense skeleton (P1 group 2, #36), so a link's `#…` target is not on the page when
// it is first looked for: a document load races the browser's own fragment scroll against React's reveal, and on a client
// navigation Next's router sees only the skeleton and drops a target it cannot find for good. This mounts with the body and
// looks again, so the desk's "Open fixtures" still lands on the waiting strip (`#table-waiting`), and the other anchors with it.
import { useEffect } from "react";

export function ScrollToHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    // `scrollIntoView` honours the target's own scroll margin, which is what clears the sticky header.
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
