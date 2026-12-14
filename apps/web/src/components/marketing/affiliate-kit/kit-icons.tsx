// The kit's four glyphs, drawn inline (no sprite, no icon package). Decorative: the text beside each one carries the meaning, so every
// glyph is aria-hidden. Used by the server sections and the client islands alike, so this file has no "use client".
const base = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "aria-hidden": true, focusable: false } as const;

export function CheckIcon() {
  return (
    <svg {...base} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.2 4.2L19 7" />
    </svg>
  );
}

export function CrossIcon() {
  return (
    <svg {...base} strokeWidth="2.6" strokeLinecap="round">
      <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
    </svg>
  );
}

export function CopyIcon() {
  return (
    <svg {...base} strokeWidth="2">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" />
    </svg>
  );
}

export function DownloadIcon() {
  return (
    <svg {...base} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14" />
    </svg>
  );
}
