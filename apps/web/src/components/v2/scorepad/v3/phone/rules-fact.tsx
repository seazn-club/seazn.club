"use client";

// The rules of the match, among the facts the phone pad says of it before the Start and in its Match menu. Both pages that mount the
// pad use it. The words are the server's own line (`formatLineOf`), in the reader's language: none are made here.
import { useCallback, useState, type ReactNode } from "react";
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

/** The row, in a list of two columns. Its label is longer than the others and its words are a sentence, so it takes the width of both. */
export function rulesFact(line: string | null, label: string, ink: string, msg: (key: MessageKey) => string): ReactNode {
  return (
    line !== null && (
      <>
        <dt className={`col-span-2 ${label}`}>{msg("rulesStrip.format")}</dt>
        <dd data-role="phone-rules" className={`col-span-2 min-w-0 break-words ${ink}`}>
          {line}
        </dd>
      </>
    )
  );
}
