"use client";
// The quick match home's "Show on a TV" (hall TV court screens, plan Task 10; spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-
// slideshow-design.md §5.4, §5.5), the button beside Share's Show QR and the sheet it opens on its own line of that row. A quick match has no
// courts, so this is its ONE implicit court's screen: the live match, else the next one to play, else the table.
//
//   - The link is made ON THE TAP, never at creation: the first tap asks `POST /q/<token>/tv` (idempotent: a second tap, a second phone and a
//     reload get the same link), and the sheet shows what the SERVER answers. Later taps on the button only open and close the sheet.
//   - The sheet: the screen's address in a read-only field (Copy, Open in a new tab, a QR of the address for a phone to carry it to the TV), the
//     scoring QR checkbox, Regenerate and Revoke, each behind an on-screen question, never a native dialog.
//   - The scoring QR checkbox (owner copy, the shared `tvScoringQr.*` keys) is CHECKED for a new link, because the server made it ON; it is
//     READ BACK from every answer, never assumed. Ticked, the TV shows a QR that lets anyone who can see the screen score the match now up, so the
//     sheet carries the Private badge. Untick: the TV shows the score only, and what it had minted stops working. The tap shows at once (a slow hall
//     connection must not look like a dead tap) and settles on the answer: a refused or failed request snaps back to what the server holds.
//   - One request at a time (`inFlight`, a ref, because a second tap can beat state), so a double tap cannot mint two codes.
//   - A screen's address is the screen's lookup key, not a credential (opening it scores nothing), but it is the screen's address, so every element
//     that paints it carries `ph-no-capture` and the QR is drawn `sensitive` (scrub-secret-painters.test.ts).
//   - A 404 from any door means the link is gone (the sweep, another phone's Revoke): the sheet forgets it, and the next tap asks the server again.
// The island learns the doors from `base` alone, `routes.quickMatchTv(token)`; the two below it are `<base>/<link id>` and `<base>/<link id>/regenerate`.
// Words are the `tvScreens.*`, `tvScoringQr.*` and `quickMatch.tv.*` keys the page's DictProvider holds.
import { useEffect, useId, useRef, useState } from "react";
import { ExternalLink, Lock, QrCode, Tv } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { PHONE_HANDOVER_QR_MAX_PX, SeaznQrImage, SeaznQrPlaceholder } from "@/components/v2/seazn-qr-image";
import { routes } from "@/lib/routes";
// A TYPE only: the encoder (`qrcode`) and the logo fetch load on the tap.
import type { SeaznQr } from "@/lib/seazn-qr";
import { useOrigin } from "@/lib/use-client-snapshot";
import { FOCUS, GHOST } from "./ghost-button";

export interface QuickMatchTvProps {
  /** `routes.quickMatchTv(token)`: the screen doors' own path. The island puts the link id after it. */
  base: string;
  /** The quick match's name: names the address field and Open for a screen reader. */
  name: string;
}

/** The part of a screen link's wire shape (`TvLink`, api-v1/schemas/tv.ts) this island reads. */
interface Screen {
  id: string;
  code: string;
  scoring_qr: boolean;
}

/** How long "Link copied" stays on the button before it reads "Copy link" again. */
const COPIED_MS = 2000;
/** A code's shape (`tv_links_code_shape`): the island refuses an answer that is not one, rather than painting it. */
const CODE_RE = /^[A-Z2-7]{8}$/;

/** A door answered something other than success: its status, so a 404 (the link is gone) can be told from a failure. */
class DoorError extends Error {
  constructor(readonly status: number) {
    super(`quick match tv door answered ${status}`);
  }
}

function screenOf(body: unknown): Screen | null {
  const data = (body as { data?: Partial<Screen> } | null)?.data;
  if (!data || typeof data.id !== "string" || typeof data.code !== "string" || !CODE_RE.test(data.code) || typeof data.scoring_qr !== "boolean") {
    return null;
  }
  return { id: data.id, code: data.code, scoring_qr: data.scoring_qr };
}

/** One door call. A 204 answers null; a 2xx whose body is not a screen is a failure (never painted). */
async function door(url: string, method: "POST" | "PATCH" | "DELETE", json?: unknown): Promise<Screen | null> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  if (!res.ok) throw new DoorError(res.status);
  if (res.status === 204) return null;
  const screen = screenOf(await res.json().catch(() => null));
  if (screen === null) throw new DoorError(502);
  return screen;
}

type Pending = "regenerate" | "revoke";

export function QuickMatchTv({ base, name }: QuickMatchTvProps) {
  const msg = useMsg();
  // "" on the server and through hydration; live from the first browser render.
  const origin = useOrigin();
  const uid = useId();
  const sheetId = `${uid}-sheet`;
  const toggleId = `${uid}-toggle`;
  const regenerateId = `${uid}-regenerate`;
  const revokeId = `${uid}-revoke`;
  const urlId = `${uid}-url`;
  const labelId = `${uid}-scoring-label`;
  const helpId = `${uid}-scoring-help`;
  const [screen, setScreen] = useState<Screen | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The checkbox as the guest just tapped it, while the request is out (the answer, not the tap, then settles it). */
  const [tapped, setTapped] = useState<boolean | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [failed, setFailed] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  /** The drawn symbols, by CODE (a regenerated screen has a new code, so never a stale picture). */
  const [qrs, setQrs] = useState<Record<string, SeaznQr | "failed">>({});
  const [copied, setCopied] = useState(false);
  const [copies, setCopies] = useState(0);
  const inFlight = useRef(false);
  const drawing = useRef(false);
  /** The control keyboard focus goes to after the next render (review m2), when the one it was on leaves the page or the question closes:
   *  the question goes back to the button that opened it, a Revoke or a 404 that forgets the screen to Show on a TV. Focused from an effect,
   *  so the element is drawn and enabled by then. A tick keeps its own focus: the checkbox is never disabled. */
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    document.getElementById(id)?.focus();
  });

  // "Link copied" goes back to "Copy link" COPIED_MS after the LAST copy: each copy re-arms it, and leaving the page clears it.
  useEffect(() => {
    if (copies === 0) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copies]);

  const addressOf = (code: string) => (origin ? new URL(routes.tv(code), origin).href : routes.tv(code));
  /** The address as a person types it on a TV: no scheme, the code split off so it can be set in bold. Null when the route no longer ends in the
   *  code (it cannot be split to bold it): the line is left out, the field still carries the address, and a render never throws for it. */
  function addressParts(code: string): { lead: string } | null {
    const path = routes.tv(code);
    if (!path.endsWith(code)) return null;
    return { lead: `${origin ? new URL(origin).host : ""}${path.slice(0, path.length - code.length)}` };
  }

  /** One request at a time, whatever the tap count. A 404 forgets the link; any failure says so; a settled request clears what it showed.
   *  `settleFocus`: where keyboard focus goes once the request has settled, whatever the answer; `run` may name another place (its
   *  answer), and a 404 sends it to Show on a TV. Set once, as it settles, so no render while the request is out moves focus. */
  async function act(run: () => Promise<string | void>, settleFocus: string | null = null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    let focusTo = settleFocus;
    try {
      focusTo = (await run()) ?? settleFocus;
    } catch (err) {
      setFailed(true);
      if (err instanceof DoorError && err.status === 404) {
        setScreen(null);
        setQrOpen(false);
        // Whatever control the guest was on went with the screen.
        focusTo = toggleId;
      }
    } finally {
      refocus.current = focusTo;
      inFlight.current = false;
      setBusy(false);
      setPending(null);
      setTapped(null);
    }
  }

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (screen === null) void act(async () => setScreen(await door(base, "POST")));
  }

  const setScoring = (current: Screen, on: boolean) => {
    if (!inFlight.current) setTapped(on);
    return act(async () => {
      const next = await door(`${base}/${current.id}`, "PATCH", { scoring_qr: on });
      if (next !== null) setScreen(next);
    });
  };
  // The question closes whatever the answer (`act` clears it): focus goes back to the button that opened it, or, once a Revoke has taken
  // the sheet away, to Show on a TV.
  const regenerate = (current: Screen) =>
    act(async () => {
      const next = await door(`${base}/${current.id}/regenerate`, "POST");
      if (next !== null) setScreen(next);
      setQrOpen(false);
    }, regenerateId);
  const revoke = (current: Screen) =>
    act(async () => {
      await door(`${base}/${current.id}`, "DELETE");
      setScreen(null);
      setQrOpen(false);
      setOpen(false);
      return toggleId;
    }, revokeId);

  async function copy(code: string) {
    const url = new URL(routes.tv(code), window.location.origin).href;
    try {
      // A missing clipboard throws (a TypeError on `undefined`), the same as a refusal: both select the address instead.
      await navigator.clipboard.writeText(url);
    } catch {
      const el = document.getElementById(urlId) as HTMLInputElement | null;
      el?.focus();
      el?.select();
      el?.setSelectionRange(0, url.length);
      return;
    }
    setCopied(true);
    setCopies((n) => n + 1);
  }

  async function toggleQr(code: string) {
    if (qrOpen) {
      setQrOpen(false);
      return;
    }
    setQrOpen(true);
    const have = qrs[code];
    if ((have !== undefined && have !== "failed") || drawing.current) return;
    drawing.current = true;
    try {
      const { renderSeaznQr } = await import("@/lib/seazn-qr");
      const symbol = await renderSeaznQr(new URL(routes.tv(code), window.location.origin).href);
      setQrs((m) => ({ ...m, [code]: symbol }));
    } catch {
      // No symbol (the encoder's chunk or the page went away): close the toggle so no empty card stays open; its next tap retries.
      setQrs((m) => ({ ...m, [code]: "failed" }));
      setQrOpen(false);
    } finally {
      drawing.current = false;
    }
  }

  const BTN = `${GHOST} flex-1 basis-28 text-xs`;
  /** The panel is drawn once there is something to show in it: the screen, or what went wrong. */
  const panelShown = open && (screen !== null || failed);

  /** The question both destructive doors open. */
  function question(current: Screen) {
    if (pending === null) return null;
    const revoking = pending === "revoke";
    return (
      <div data-testid="qm-tv-confirm" className="flex min-w-0 flex-col gap-2 rounded-xl border border-[rgb(239_68_68/0.55)] bg-[rgb(239_68_68/0.14)] p-3 text-left">
        <p role="alert" className="min-w-0 text-xs leading-snug text-cream [overflow-wrap:anywhere]">
          {msg(revoking ? "tvScreens.revoke.warn" : "tvScreens.regenerate.warn")}
        </p>
        <div className="flex min-w-0 flex-wrap gap-2">
          <button
            type="button"
            data-testid="qm-tv-confirm-yes"
            // Says it is waiting and keeps its focus while the request is out (review m2); a second tap is not sent (`act`'s guard).
            aria-disabled={busy || undefined}
            onClick={() => (revoking ? revoke(current) : regenerate(current))}
            className={`${GHOST} flex-1 basis-28 border-[rgb(239_68_68/0.7)] text-xs aria-disabled:opacity-60`}
          >
            {msg(revoking ? "tvScreens.revoke.confirm" : "tvScreens.regenerate.confirm")}
          </button>
          <button
            type="button"
            data-testid="qm-tv-confirm-keep"
            disabled={busy}
            onClick={() => {
              refocus.current = revoking ? revokeId : regenerateId;
              setPending(null);
            }}
            className={`${GHOST} flex-1 basis-28 text-xs`}
          >
            {msg("tvScreens.keep")}
          </button>
        </div>
      </div>
    );
  }

  function sheet(current: Screen) {
    const symbol = qrs[current.code];
    const parts = addressParts(current.code);
    return (
      <div data-testid="qm-tv-sheet" className="flex min-w-0 flex-col gap-3">
        {current.scoring_qr ? (
          <p
            data-testid="qm-tv-private"
            className="flex min-w-0 items-start gap-1.5 rounded-lg border border-[rgb(251_191_36/0.45)] bg-[rgb(251_191_36/0.12)] px-2.5 py-1.5 text-xs font-medium text-amber-200"
          >
            <Lock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 flex-none" strokeWidth={2} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{msg("tvScoringQr.private")}</span>
          </p>
        ) : null}
        <div className="min-w-0">
          <label htmlFor={urlId} className="block text-xs font-medium text-[#b7aede]">
            {msg("tvScreens.linkLabel", { name })}
          </label>
          <input
            id={urlId}
            data-testid="qm-tv-url"
            type="text"
            readOnly
            value={addressOf(current.code)}
            onFocus={(e) => e.currentTarget.select()}
            className={`ph-no-capture mt-1 min-h-11 w-full min-w-0 truncate rounded-lg border border-[#4a3885] bg-night px-3 font-mono text-xs text-cream ${FOCUS}`}
          />
          {/* The field holds the full address for Copy and select-all but cannot wrap, so at 320 it cuts the address before the code. This line is the same address as a
              person reads it off the page and types on a TV's browser, hidden from assistive technology because the field is the same value, named and focusable. */}
          {parts === null ? null : (
            <p data-testid="qm-tv-text" aria-hidden="true" className="ph-no-capture mt-1.5 font-mono text-sm text-cream [overflow-wrap:anywhere]">
              {parts.lead}
              <strong className="font-bold text-[color:var(--mk-lime)]">{current.code}</strong>
            </p>
          )}
          <p className="mt-1 text-xs text-[#b7aede]">{msg("quickMatch.tv.hint")}</p>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <button type="button" data-testid="qm-tv-copy" onClick={() => copy(current.code)} className={BTN}>
            {copied ? msg("tvScreens.copied") : msg("tvScreens.copy")}
          </button>
          <button type="button" data-testid="qm-tv-qr-toggle" aria-expanded={qrOpen} onClick={() => toggleQr(current.code)} className={BTN}>
            <QrCode aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
            <span className="min-w-0">{qrOpen ? msg("tvScreens.hideQr") : msg("tvScreens.showQr")}</span>
          </button>
          <a
            data-testid="qm-tv-open"
            href={addressOf(current.code)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={msg("tvScreens.openAria", { name })}
            className={`${BTN} ph-no-capture`}
          >
            <ExternalLink aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
            <span className="min-w-0">{msg("tvScreens.open")}</span>
          </a>
        </div>
        {qrOpen ? (
          // White under the symbol: a QR scans dark on light. The address is on the page already; this is a phone's way to carry it.
          <div data-testid="qm-tv-qr" className="ph-no-capture mx-auto w-full max-w-[24rem] min-w-0 rounded-xl bg-white p-3">
            {symbol === undefined || symbol === "failed" ? (
              <SeaznQrPlaceholder maxSize={PHONE_HANDOVER_QR_MAX_PX} modules={null} />
            ) : (
              <SeaznQrImage qr={symbol} alt={msg("tvScreens.qrAlt")} testId="qm-tv-qr-image" sensitive maxSize={PHONE_HANDOVER_QR_MAX_PX} />
            )}
          </div>
        ) : null}
        <label className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-[#4a3885] p-3">
          <input
            type="checkbox"
            data-testid="qm-tv-scoring"
            checked={tapped ?? current.scoring_qr}
            // Never `disabled`: a disabled control drops keyboard focus (review m2). It says it is waiting; a tap meanwhile is not sent.
            aria-disabled={busy || undefined}
            aria-labelledby={labelId}
            aria-describedby={helpId}
            onChange={(e) => setScoring(current, e.currentTarget.checked)}
            className="mt-0.5 h-5 w-5 flex-none accent-[#a3e635] aria-disabled:opacity-60"
          />
          <span className="min-w-0">
            <span id={labelId} className="block text-sm font-medium text-cream [overflow-wrap:anywhere]">
              {msg("tvScoringQr.label")}
            </span>
            <span id={helpId} className="mt-0.5 block text-xs text-[#b7aede] [overflow-wrap:anywhere]">
              {msg("tvScoringQr.help")}
            </span>
          </span>
        </label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <button type="button" id={regenerateId} data-testid="qm-tv-regenerate" disabled={busy} onClick={() => setPending("regenerate")} className={BTN}>
            {msg("tvScreens.regenerate")}
          </button>
          <button type="button" id={revokeId} data-testid="qm-tv-revoke" disabled={busy} onClick={() => setPending("revoke")} className={BTN}>
            {msg("tvScreens.revoke")}
          </button>
        </div>
        {question(current)}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        id={toggleId}
        data-testid="qm-tv-toggle"
        aria-expanded={open}
        // Only while the panel is drawn (review m3): never an id that is not in the page, as while the first tap is out.
        aria-controls={panelShown ? sheetId : undefined}
        aria-busy={busy || undefined}
        onClick={toggle}
        className={`${GHOST} flex-1 basis-32`}
      >
        <Tv aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
        <span className="min-w-0">{msg("tvScreens.create")}</span>
      </button>
      {/* "Link copied" read out, not only shown: the button's own words change silently for a screen reader. */}
      <span data-testid="qm-tv-status" role="status" className="sr-only">
        <span key={copies}>{copied ? msg("tvScreens.copied") : ""}</span>
      </span>
      {panelShown ? (
        <div id={sheetId} data-testid="qm-tv-panel" className="ph-no-capture min-w-0 basis-full rounded-xl border border-[#4a3885] p-3">
          {failed ? (
            <p data-testid="qm-tv-error" role="alert" className="mb-3 rounded-lg border border-[rgb(239_68_68/0.55)] bg-[rgb(239_68_68/0.14)] px-3 py-2 text-xs text-cream [overflow-wrap:anywhere]">
              {msg("tvScreens.error")}
            </p>
          ) : null}
          {screen === null ? null : sheet(screen)}
        </div>
      ) : null}
    </>
  );
}
