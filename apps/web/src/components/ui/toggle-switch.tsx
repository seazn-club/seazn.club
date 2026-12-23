"use client";

// A switch that names what it controls: the words stay the same on and off, and `aria-checked` says which it is. A real button, so
// Space and Enter both flip it. The slim switch on the Sponsors pages is the same control with its words outside it.
import type { ReactNode } from "react";

export function ToggleSwitch({
  checked,
  onChange,
  testId,
  children,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className="btn btn-ghost min-h-11 gap-2 px-3 py-1.5 text-xs"
    >
      <span
        aria-hidden="true"
        className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none ${checked ? "bg-purple-600" : "bg-slate-300"}`}
      >
        <span
          className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${checked ? "translate-x-4" : ""}`}
        />
      </span>
      {children}
    </button>
  );
}
