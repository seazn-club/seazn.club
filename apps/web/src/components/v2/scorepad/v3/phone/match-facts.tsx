"use client";

// What the phone pad says of a match besides its score: where it belongs, its court and time, and its rules. Before the Start on the
// board, then among its match details on the house's light ground (`day`). Both pages that mount the pad use it. The place and the rules
// are the server's own lines (`matchPlaceOf`, `formatLineOf`), in the reader's language: none are made here.
import { Fragment, useCallback, useState, type ReactNode } from "react";
import type { MessageKey } from "@/lib/messages";

/**
 * The line in force: the one the page was loaded with, until the pad or the page's own write follows a correction (`onCorrected`).
 * That one stands until the page brings rules at least as new. A correction the server has no words for leaves no line, because the
 * old one would be wrong.
 */
export function useRulesLine(loaded: string | null | undefined, loadedVersion: number | undefined) {
  const [corrected, setCorrected] = useState<{ version: number; line: string | null } | null>(null);
  const onCorrected = useCallback(
    (version: number, line: string | null) => setCorrected((prev) => (prev !== null && prev.version > version ? prev : { version, line })),
    [],
  );
  const line = corrected !== null && corrected.version > (loadedVersion ?? -1) ? corrected.line : loaded;
  return { rulesLine: line || null, onCorrected };
}

/** The competition, the division, then what tells this match from the others there. A long name wraps once. */
export function matchPlace(lines: readonly string[], day = false): ReactNode {
  return (
    lines.length > 0 && (
      <div data-role="phone-place" className={`flex min-w-0 flex-col gap-0.5 ${day ? "text-base text-slate-600" : "font-phone text-lg font-semibold leading-snug text-phone-ink-2"}`}>
        {lines.map((line, at) => (
          <p key={at} className={`line-clamp-2 break-words ${at < lines.length - 1 ? "" : day ? "font-semibold text-slate-900" : "text-phone-ink"}`}>
            {line}
          </p>
        ))}
      </div>
    )
  );
}

/** Two columns, a row for each fact there is. The rules are a sentence under a longer label, so they take the width of both. */
export function matchFacts(facts: readonly (readonly [label: MessageKey, fact: ReactNode])[], rules: string | null, msg: (key: MessageKey) => string, day = false): ReactNode {
  const [label, ink] = day ? ["text-slate-600", "text-slate-900"] : ["pad-ink-70", "pad-ink"];
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {facts.map(
        ([key, fact]) =>
          fact && (
            <Fragment key={key}>
              <dt className={label}>{msg(key)}</dt>
              <dd className={`min-w-0 break-words ${ink}`}>{fact}</dd>
            </Fragment>
          ),
      )}
      {rules !== null && (
        <>
          <dt className={`col-span-2 ${label}`}>{msg("rulesStrip.format")}</dt>
          <dd data-role="phone-rules" className={`col-span-2 min-w-0 break-words ${ink}`}>
            {rules}
          </dd>
        </>
      )}
    </dl>
  );
}
