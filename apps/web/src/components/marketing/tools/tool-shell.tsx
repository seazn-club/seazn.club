"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseEntrantLines, type ToolDrawResult } from "@/lib/marketing/tool-draw-types";
import { saveToolHandoff } from "@/lib/marketing/tool-handoff";
import { TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import { isAbortError, postToolDraw } from "./draw-client";
import type { ToolShellLabels } from "./tool-labels";
import "./tools.css";

/** Aborts stale in-flight draw requests and keeps busy/error synced to the latest request. */
export function useToolRunner<T extends ToolDrawResult>(networkError: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const submit = async (payload: Record<string, unknown>, onSuccess: (next: T) => void) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const reqId = ++seqRef.current;
    setError(null);
    setBusy(true);
    try {
      const next = await postToolDraw<T>(payload, ac.signal);
      if (reqId === seqRef.current) onSuccess(next);
    } catch (err) {
      if (reqId === seqRef.current && !isAbortError(err)) {
        setError(err instanceof Error ? err.message : networkError);
      }
    } finally {
      if (reqId === seqRef.current) setBusy(false);
    }
  };

  return { busy, error, setError, submit };
}

export function fillVars(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

export function ToolShell({
  testId,
  labels,
  entrantsText,
  onEntrantsChange,
  presets = [4, 8, 16],
  onApplyPreset,
  extraControls,
  onGenerate,
  onShuffle,
  busy,
  error,
  sheetTitle,
  sheetMeta,
  handoffHref,
  handoffFormat,
  formatCopyText,
  children,
}: {
  testId: string;
  labels: ToolShellLabels;
  entrantsText: string;
  onEntrantsChange: (next: string) => void;
  presets?: readonly number[];
  onApplyPreset: (count: number) => void;
  extraControls: ReactNode;
  onGenerate: () => void;
  onShuffle: () => void;
  busy: boolean;
  error: string | null;
  sheetTitle: string;
  sheetMeta: string;
  handoffHref: string;
  handoffFormat: string;
  formatCopyText: (heading: string, meta: string) => string;
  children: ReactNode;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [eventTitle, setEventTitle] = useState("");
  const [copied, setCopied] = useState(false);
  // Only a list the visitor typed is carried on: the sample teams a tool opens with (or a preset writes) never are.
  const [edited, setEdited] = useState(false);

  const trimmedTitle = eventTitle.trim();
  const displayTitle = trimmedTitle || sheetTitle;
  const displayMeta = trimmedTitle ? `${sheetTitle} · ${sheetMeta}` : sheetMeta;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Clicking hero primary (#try) focuses the entrants editor and flashes controls,
  // even when #try is already visible above the fold on desktop.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const activate = () => {
      controlsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      textareaRef.current?.focus({ preventScroll: true });
      setFlashing(false);
      requestAnimationFrame(() => {
        setFlashing(true);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => setFlashing(false), 750);
      });
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href="#try"]');
      if (anchor) activate();
    };
    const onHash = () => {
      if (window.location.hash === "#try") activate();
    };
    document.addEventListener("click", onDocClick);
    window.addEventListener("hashchange", onHash);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("click", onDocClick);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  return (
    <div className="mkt-stage" data-testid={testId}>
      <div
        ref={controlsRef}
        className={`mkp-tile mkt-tool-controls${flashing ? " mkp-flash" : ""}`}
        data-flashing={flashing ? "true" : undefined}
      >
        <small>
          <b>1</b>
          {labels.stepControls}
        </small>
        <div className="mkp-pad mkt-controls">
          <div>
            <label className="mkt-label" htmlFor={`${testId}-title`}>
              {labels.eventTitleLabel}
            </label>
            <input
              id={`${testId}-title`}
              data-testid={`${testId}-title`}
              type="text"
              maxLength={100}
              className="mkt-input"
              placeholder={labels.eventTitlePlaceholder}
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
            />
          </div>
          {extraControls}
          <div>
            <label className="mkt-label" htmlFor={`${testId}-entrants`}>
              {labels.entrantsLabel}
            </label>
            <textarea
              ref={textareaRef}
              id={`${testId}-entrants`}
              data-testid={`${testId}-entrants`}
              className="mkt-textarea"
              value={entrantsText}
              onChange={(e) => {
                setEdited(true);
                onEntrantsChange(e.target.value);
              }}
            />
            <p className="mt-1 text-xs text-[#5d5873]">{labels.entrantsHint}</p>
            <div className="mkt-presets">
              {presets.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="mkt-chip"
                  data-testid={`${testId}-preset-${n}`}
                  onClick={() => {
                    setEdited(false);
                    onApplyPreset(n);
                  }}
                >
                  {fillVars(labels.presetPrefix, { n })}
                </button>
              ))}
            </div>
          </div>
          {error ? (
            <p role="alert" className="mkt-err" data-testid={`${testId}-error`}>
              {error}
            </p>
          ) : null}
          <div className="mkt-actions">
            <button
              type="button"
              className="mkt-btn-primary"
              data-testid={`${testId}-generate`}
              disabled={busy}
              onClick={onGenerate}
            >
              {busy ? labels.generating : labels.generate}
            </button>
            <button
              type="button"
              className="mkt-btn-secondary"
              data-testid={`${testId}-shuffle`}
              disabled={busy}
              onClick={onShuffle}
            >
              {labels.shuffle}
            </button>
          </div>
        </div>
      </div>

      <div className="mkp-tile">
        <small>
          <b>2</b>
          {labels.stepDraw}
        </small>
        <div className="mkt-sheet">
          <div className="mkt-sheet-head">
            <h3 data-testid={`${testId}-sheet-title`}>{displayTitle}</h3>
            <span className="mkt-sheet-meta" data-testid={`${testId}-sheet-meta`}>
              {displayMeta}
            </span>
          </div>
          {children}
          <div className="mkt-cta-bar">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="mkt-print-btn"
                data-testid={`${testId}-print`}
                onClick={() => window.print()}
              >
                {labels.print}
              </button>
              <button
                type="button"
                className="mkt-btn-secondary"
                data-testid={`${testId}-copy`}
                data-copied={copied ? "true" : undefined}
                onClick={() => {
                  const text = formatCopyText(displayTitle, displayMeta);
                  void navigator.clipboard?.writeText(text).catch(() => {});
                  setCopied(true);
                  if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? labels.copied : labels.copy}
              </button>
            </div>
            <Link
              className="mkp-btn mkp-btn-l"
              href={handoffHref}
              data-testid={`${testId}-handoff`}
              onClick={() => {
                saveToolHandoff({
                  eventTitle: trimmedTitle,
                  // Americano links to /login, which reads no names: saving them would leak into a later /start in this tab.
                  entrants:
                    edited && handoffFormat !== "americano"
                      ? parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength)
                      : [],
                  format: handoffFormat,
                });
              }}
            >
              {labels.runLive}
            </Link>
          </div>
          <p className="mkt-print-only">{labels.printFooter}</p>
        </div>
      </div>
    </div>
  );
}
