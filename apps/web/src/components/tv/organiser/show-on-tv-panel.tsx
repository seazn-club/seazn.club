"use client";
// The organiser's Screens panel (hall TV court screens, plan Task 9; spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md
// §5.3, §5.4; the mock's organiser panel is the layout reference only). One ROW per court that has a match on it (or already has a
// screen), and one each for the competition's wall and slideshow, all in the same style (owner, 2026-12-13: the page is one list).
// A row is collapsed: its name, its venue, the screen's short address (or "No screen yet") and a status. A row WITHOUT a link has
// nothing to open, so it is no disclosure: "Show on a TV" sits on the row itself. A row WITH one is a real disclosure button
// (`aria-expanded`, `aria-controls`; a native button, so Enter and Space work) whose details sit under it, in the DOM and `hidden`
// while collapsed (the controlled id always exists, and an open QR or a half-made choice survives a collapse). Every row starts
// collapsed except the one the organiser has just made a screen for. The details show:
//
//   - the screen's address, `<this origin>/tv/<code>`, in a read-only field, with Copy, a QR of the address (for a phone to carry it
//     to a TV) and Open in a new tab. The address is the screen's lookup key and not a credential (opening it scores nothing), but it
//     is still the screen's address, so every element that paints it carries `ph-no-capture` and the QR is drawn `sensitive`.
//   - a court's scoring-QR switch (default OFF), READ BACK from the link the server returns, so a reload shows the true state. ON marks
//     the card "Private": anyone who can see that TV can scan the QR and score the match now on the court. A wall has no switch,
//     ever: it is the one screen that shows every court, and the server refuses a wall asked ON too (422).
//   - Regenerate (a new code; the old one answers "link replaced") and Revoke (the screen goes off), each behind an on-screen
//     question, never a native dialog.
//   - A SLIDESHOW (hall TV slideshow, Task 7) is the third kind: the competition's tables, brackets and results in turn. It has no scoring
//     switch and its screen has no QR, ever. In place of the switch it has one box per division: every box is ticked while the stored
//     ticks are null (which also takes a division added later), the LAST ticked box is locked (a slideshow with nothing to show is no
//     screen), all ticked is sent as null, and only ids of `divisions` are ever sent. Beside the address it says, in words, who can see
//     it: anyone with the link, every table, bracket and result of the ticked divisions, a private competition included, until the link
//     is revoked (owner question O4). Like the switch, the boxes show the server's answer, never the tap's.
//
// The panel keeps the server's answer, not its own guess: every action writes the link the route returned (a toggle's read-back, a
// regenerate's new code) into state, and a failed action re-reads the whole list so a stale card (a link revoked in another tab) heals.
// One action at a time (`inFlight`, a ref, because a second tap can beat state), so a double tap cannot mint two codes.
//
// The words are the `tvScreens.*` and shared `tvScoringQr.*` keys (the quick-match sheet reuses the latter): all four locales.
import { useId, useRef, useState } from "react";
import { ChevronDown, ExternalLink, Eye, Lock, QrCode, Tv } from "lucide-react";
import Link from "@/components/ui/console-link";
import { useMsg } from "@/components/i18n/dict-provider";
import { PHONE_HANDOVER_QR_MAX_PX, SeaznQrImage, SeaznQrPlaceholder } from "@/components/v2/seazn-qr-image";
import { apiV1 } from "@/lib/client-v1";
import { routes } from "@/lib/routes";
// TYPES only: the zod schemas never reach the browser bundle, and the encoder loads on the tap.
import type { SeaznQr } from "@/lib/seazn-qr";
import type { TvLink, TvScreens, TvSlideshow } from "@/server/api-v1/schemas";
import { useOrigin } from "@/lib/use-client-snapshot";

export interface ShowOnTvPanelProps {
  competitionId: string;
  /** The first paint: the server's read model (`GET /competitions/{id}/tv-links`), scoring switches read back from the links. */
  initial: TvScreens;
  /** Where a court gets its matches: the empty state's way out (the competition's schedule board). */
  scheduleHref: string;
  /** The competition cannot be read by anyone with its address (visibility `private`): the slideshow link then shows it ANYWAY, and the
   *  card says so. For a public or unlisted competition the link shows nothing the public pages do not, and the card does not claim it
   *  does. Required, no default: a forgotten prop must not quietly understate who can see a private competition. */
  competitionPrivate: boolean;
}

/** How long "Link copied" stays on the button before it reads "Copy link" again. */
const COPIED_MS = 2000;

/** A card's key: a court's id, the wall's, or the slideshow's. */
/** The list of rows: one bordered box, a hairline between rows, so the three kinds of screen read as one list. The box clips its corners
 *  (a hovered row's tint), so a row's focus ring is drawn inside it. */
const ROWS = "min-w-0 divide-y divide-purple-100 overflow-hidden rounded-xl border border-purple-100 bg-white shadow-sm";

const WALL = "wall";
const SLIDESHOW = "slideshow";

type CardKind = "court" | "wall" | "slideshow";

type Pending = { key: string; kind: "regenerate" | "revoke" };

export function ShowOnTvPanel({ competitionId, initial, scheduleHref, competitionPrivate }: ShowOnTvPanelProps) {
  const msg = useMsg();
  // "" on the server and through hydration (the field holds the path until then); live from the first browser render.
  const origin = useOrigin();
  const uid = useId();
  const [screens, setScreens] = useState<TvScreens>(initial);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The switch the organiser just tapped, shown as tapped while the request is out (the answer, not the tap, then settles it). */
  const [tapped, setTapped] = useState<{ key: string; on: boolean } | null>(null);
  /** The ticks the organiser just made, shown as made while the request is out (the answer then settles it, as the switch's does). */
  const [ticking, setTicking] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [qrKey, setQrKey] = useState<string | null>(null);
  /** The drawn symbols, by CODE (a regenerated screen has a new code, so never a stale picture). */
  const [qrs, setQrs] = useState<Record<string, SeaznQr | "failed">>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [copies, setCopies] = useState(0);
  /** The rows whose details are open. Empty on first paint; a row the organiser has just made a screen for is added (see `create`). */
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(false);
  const drawing = useRef(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fieldId = (key: string) => `${uid}-url-${key}`;
  const helpId = (key: string) => `${uid}-help-${key}`;
  const labelId = (key: string) => `${uid}-label-${key}`;
  const detailsId = (key: string) => `${uid}-details-${key}`;
  const toggleId = (key: string) => `${uid}-toggle-${key}`;
  const setOpen = (key: string, open: boolean) =>
    setOpenKeys((s) => {
      if (s.has(key) === open) return s;
      const next = new Set(s);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const addressOf = (code: string) => (origin ? new URL(routes.tv(code), origin).href : routes.tv(code));
  /** The address as a person types it on a TV: no scheme, the code split off so it can be set in bold. Host and path are one string
   *  (adjacent text nodes would be separated in the server's HTML). Null when the route no longer ends in the code (it cannot be split
   *  to bold the code): the line is left out and the field above still carries the address. A render never throws for it. */
  function addressParts(code: string): { lead: string } | null {
    const path = routes.tv(code);
    if (!path.endsWith(code)) return null;
    return { lead: `${origin ? new URL(origin).host : ""}${path.slice(0, path.length - code.length)}` };
  }
  /** What a court is called in its link's label and Open's name: its name, plus its venue when the same name is in two venues. */
  const nameCounts = new Map<string, number>();
  for (const c of screens.courts) nameCounts.set(c.court_name, (nameCounts.get(c.court_name) ?? 0) + 1);
  const courtName = (c: TvScreens["courts"][number]) =>
    (nameCounts.get(c.court_name) ?? 0) > 1 ? `${c.court_name} \u00b7 ${c.venue_name}` : c.court_name;

  /** Write one card's link (or none) into state. */
  function put(key: string, link: TvLink | null) {
    setScreens((s) => {
      if (key === WALL) return { ...s, wall: link };
      // A new slideshow shows every division; a regenerated one keeps the ticks it had (the server's replacement does).
      if (key === SLIDESHOW) return { ...s, slideshow: link === null ? null : { link, division_ids: s.slideshow?.division_ids ?? null } };
      return { ...s, courts: s.courts.map((c) => (c.court_id === key ? { ...c, link } : c)) };
    });
  }

  async function resync() {
    try {
      setScreens(await apiV1<TvScreens>(`/api/v1/competitions/${competitionId}/tv-links`));
    } catch {
      // The list could not be re-read either: the notice already says it did not work, and the cards stay as they were.
    }
  }

  /** One action at a time, whatever the tap count; a failure says so and re-reads the list. */
  async function act(key: string, run: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setFailed(false);
    try {
      await run();
    } catch {
      setFailed(true);
      await resync();
    } finally {
      inFlight.current = false;
      setBusy(null);
      setPending(null);
      setTapped(null);
      setTicking(null);
    }
  }

  const create = (key: string) =>
    act(key, async () => {
      const link = await apiV1<TvLink>(`/api/v1/competitions/${competitionId}/tv-links`, {
        method: "POST",
        json: key === WALL ? { kind: "wall" } : key === SLIDESHOW ? { kind: "slideshow" } : { kind: "court", court_id: key },
      });
      put(key, link);
      // The row that has just got a screen shows it: the address to type on the TV is what the organiser came for.
      setOpen(key, true);
      // Creating is idempotent: a tab that was stale gets the competition's existing slideshow back, with ticks this tab never saw.
      if (key === SLIDESHOW) await resync();
    });

  const setScoring = (key: string, link: TvLink, on: boolean) => {
    // Shown at once so the tap answers on a slow hall connection; `act` clears it when the request ends, and the card then shows
    // the link the server returned (a refused or failed request snaps the switch back to what the server holds).
    if (!inFlight.current) setTapped({ key, on });
    return act(key, async () => {
      put(key, await apiV1<TvLink>(`/api/v1/competitions/${competitionId}/tv-links/${link.id}`, { method: "PATCH", json: { scoring_qr: on } }));
    });
  };

  /** The divisions the slideshow shows now, as `divisions` has them: every one while the stored ticks are null, else those it lists
   *  (an id since archived is no box, so it ticks nothing). */
  const shown = (ticks: string[] | null): string[] =>
    screens.divisions.filter((d) => (ticking !== null ? ticking.includes(d.id) : ticks === null || ticks.includes(d.id))).map((d) => d.id);

  /** Tick or untick one division. The next list is built from `divisions` alone, so a stale stored id is never sent back; all ticked
   *  is `null`; and an empty list is never sent (the last ticked box is locked, and this is the second guard behind it). */
  function tick(show: TvSlideshow, id: string, on: boolean) {
    const ticked = shown(show.division_ids);
    if (ticked.includes(id) === on) return;
    const next = screens.divisions.filter((d) => (d.id === id ? on : ticked.includes(d.id))).map((d) => d.id);
    if (next.length === 0) return;
    if (!inFlight.current) setTicking(next);
    return act(SLIDESHOW, async () => {
      const answer = await apiV1<TvSlideshow>(`/api/v1/competitions/${competitionId}/tv-links/${show.link.id}`, {
        method: "PATCH",
        json: { division_ids: next.length === screens.divisions.length ? null : next },
      });
      setScreens((s) => ({ ...s, slideshow: answer }));
    });
  }

  const regenerate = (key: string, link: TvLink) =>
    act(key, async () => {
      put(key, await apiV1<TvLink>(`/api/v1/competitions/${competitionId}/tv-links/${link.id}/regenerate`, { method: "POST" }));
      setQrKey((k) => (k === key ? null : k));
    });

  const revoke = (key: string, link: TvLink) =>
    act(key, async () => {
      await apiV1(`/api/v1/competitions/${competitionId}/tv-links/${link.id}`, { method: "DELETE" });
      put(key, null);
      setOpen(key, false);
      setQrKey((k) => (k === key ? null : k));
    });

  async function copy(key: string, code: string) {
    const url = new URL(routes.tv(code), window.location.origin).href;
    try {
      // A missing clipboard throws (a TypeError on `undefined`), the same as a refusal: both select the address instead.
      await navigator.clipboard.writeText(url);
    } catch {
      const el = document.getElementById(fieldId(key)) as HTMLInputElement | null;
      el?.focus();
      el?.select();
      el?.setSelectionRange(0, url.length);
      return;
    }
    setCopied(key);
    setCopies((n) => n + 1);
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => {
      copiedTimer.current = null;
      setCopied(null);
    }, COPIED_MS);
  }

  async function toggleQr(key: string, code: string) {
    if (qrKey === key) {
      setQrKey(null);
      return;
    }
    setQrKey(key);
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
      setQrKey((k) => (k === key ? null : k));
    } finally {
      drawing.current = false;
    }
  }

  const BTN = "btn btn-ghost min-h-11 flex-1 basis-28 text-xs";

  /** The question both destructive doors open. */
  function question(key: string, link: TvLink) {
    if (pending === null || pending.key !== key) return null;
    const revoking = pending.kind === "revoke";
    return (
      <div data-testid="tv-confirm" className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-left">
        <p role="alert" className="text-xs text-amber-800">
          {msg(revoking ? "tvScreens.revoke.warn" : "tvScreens.regenerate.warn")}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="tv-confirm-yes"
            disabled={busy !== null}
            onClick={() => (revoking ? revoke(key, link) : regenerate(key, link))}
            className="btn btn-danger min-h-11 text-xs"
          >
            {msg(revoking ? "tvScreens.revoke.confirm" : "tvScreens.regenerate.confirm")}
          </button>
          <button
            type="button"
            data-testid="tv-confirm-keep"
            disabled={busy !== null}
            onClick={() => setPending(null)}
            className="btn btn-ghost min-h-11 text-xs"
          >
            {msg("tvScreens.keep")}
          </button>
        </div>
      </div>
    );
  }

  /** The slideshow's boxes, one per division, ticked from the server's answer. The last ticked one is locked. */
  function divisionBoxes() {
    const show = screens.slideshow;
    if (show === null) return null;
    const ticked = shown(show.division_ids);
    const only = ticked.length === 1 ? ticked[0] : null;
    return (
      <fieldset data-testid="tv-divisions" className="min-w-0 space-y-2 rounded-lg border border-purple-100 bg-white p-3">
        <legend className="px-1 text-sm font-medium text-slate-800">{msg("tvScreens.slideshow.divisions")}</legend>
        {screens.divisions.length === 0 ? (
          <p data-testid="tv-divisions-empty" className="text-xs text-slate-600">
            {msg("tvScreens.slideshow.noDivisions")}
          </p>
        ) : (
          <>
            {/* Said by what the server STORES: null is every division, later ones included; a list that happens to name every current
                division (one it listed was archived since) shows a later division only once it is ticked. */}
            <p data-testid="tv-divisions-help" className="text-xs text-slate-600">
              {msg(show.division_ids === null ? "tvScreens.slideshow.divisionsHelp" : "tvScreens.slideshow.divisionsFixed")}
            </p>
            <ul className="grid min-w-0 gap-1.5 sm:grid-cols-2">
              {screens.divisions.map((d) => (
                <li key={d.id} className="min-w-0">
                  <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md bg-white px-3 ring-1 ring-inset ring-purple-100">
                    <input
                      type="checkbox"
                      data-testid="tv-division"
                      data-division-id={d.id}
                      checked={ticked.includes(d.id)}
                      disabled={busy !== null || only === d.id}
                      aria-describedby={only === d.id ? `${uid}-last` : undefined}
                      onChange={(e) => tick(show, d.id, e.currentTarget.checked)}
                      className="h-5 w-5 flex-none accent-purple-600"
                    />
                    <span className="min-w-0 text-sm text-slate-800 [overflow-wrap:anywhere]">{d.name}</span>
                  </label>
                </li>
              ))}
            </ul>
            {only !== null ? (
              <p id={`${uid}-last`} data-testid="tv-divisions-last" className="text-xs text-slate-600">
                {msg("tvScreens.slideshow.last")}
              </p>
            ) : null}
          </>
        )}
      </fieldset>
    );
  }

  /** One row: a court's, the wall's or the slideshow's. `name` is what the screen is called in the link's label and Open's name. */
  function card(key: string, title: string, subtitle: string | null, name: string, link: TvLink | null, kind: CardKind) {
    const symbol = link ? qrs[link.code] : undefined;
    const parts = link ? addressParts(link.code) : null;
    const private_ = link !== null && kind === "court" && link.scoring_qr;
    const open = link !== null && openKeys.has(key);
    const heading = (
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          data-testid={kind === "slideshow" ? "tv-slideshow-title" : undefined}
          className="min-w-0 text-base font-semibold text-slate-800 [overflow-wrap:anywhere]"
        >
          {title}
        </span>
        {subtitle ? <span className="min-w-0 text-xs text-slate-600 [overflow-wrap:anywhere]">{subtitle}</span> : null}
      </span>
    );
    const help = kind === "wall" ? <p className="mt-1 text-xs text-slate-600">{msg("tvScreens.wall.help")}</p> : kind === "slideshow" ? <p className="mt-1 text-xs text-slate-600">{msg("tvScreens.slideshow.help")}</p> : null;
    // Who can see it, said before and after the link exists: the link is the whole door, and it opens more than a wall's does.
    const reach =
      kind === "slideshow" ? (
        <p
          data-testid="tv-slideshow-reach"
          className="flex min-w-0 items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200"
        >
          <Eye aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 flex-none" strokeWidth={2} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{msg(competitionPrivate ? "tvScreens.slideshow.reachPrivate" : "tvScreens.slideshow.reach")}</span>
        </p>
      ) : null;
    return (
      <li
        key={key}
        data-testid={kind === "court" ? "tv-court" : `tv-${kind}`}
        data-court-id={kind === "court" ? key : undefined}
        className="min-w-0"
      >
        {link === null ? (
          // Nothing to open: the way to make a screen is on the row itself, collapsed or not (there is no collapsed state to open it from).
          <div className="min-w-0 space-y-3 px-3 py-3 sm:px-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-56">
                <h3 className="min-w-0">{heading}</h3>
                <p data-testid="tv-row-address" className="mt-0.5 text-sm text-slate-600">
                  {msg("tvScreens.none")}
                </p>
                {help}
              </div>
              <button
                type="button"
                data-testid="tv-create"
                disabled={busy !== null}
                onClick={() => create(key)}
                className="btn btn-primary min-h-11 text-xs"
              >
                <Tv aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
                {msg("tvScreens.create")}
              </button>
            </div>
            {reach}
          </div>
        ) : (
          <>
            <h3 className="min-w-0">
              <button
                type="button"
                id={toggleId(key)}
                data-testid="tv-row-toggle"
                aria-expanded={open}
                aria-controls={detailsId(key)}
                onClick={() => setOpen(key, !open)}
                className="flex min-h-11 w-full min-w-0 items-center gap-3 px-3 py-3 text-left hover:bg-purple-50/60 focus-visible:-outline-offset-2 sm:px-4"
              >
                <span className="min-w-0 flex-1">
                  {heading}
                  <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    {/* The screen's short address: the path, which is what tells two rows apart. It is the screen's address all the same. */}
                    <span data-testid="tv-row-address" className="ph-no-capture font-mono text-xs text-slate-600 [overflow-wrap:anywhere]">
                      {routes.tv(link.code)}
                    </span>
                    <span
                      data-testid="tv-row-status"
                      data-private={private_ ? "true" : "false"}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                        private_ ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-purple-50 text-purple-800 ring-purple-100"
                      }`}
                    >
                      {private_ ? <Lock aria-hidden="true" className="h-3 w-3 flex-none" strokeWidth={2} /> : null}
                      {msg(private_ ? "tvScreens.status.private" : "tvScreens.status.on")}
                    </span>
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`h-5 w-5 flex-none text-slate-500 motion-safe:transition-transform ${open ? "rotate-180" : ""}`}
                  strokeWidth={2}
                />
              </button>
            </h3>
            <div
              id={detailsId(key)}
              data-testid="tv-details"
              hidden={!open}
              className="min-w-0 space-y-3 border-t border-purple-100 bg-purple-50/30 p-3 sm:p-4"
            >
              {help}
              {reach}
              {private_ ? (
                <p
                  data-testid="tv-private"
                  className="flex min-w-0 items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200"
                >
                  <Lock aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 flex-none" strokeWidth={2} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{msg("tvScoringQr.private")}</span>
                </p>
              ) : null}
              <div className="min-w-0">
                <label htmlFor={fieldId(key)} className="label">
                  {msg("tvScreens.linkLabel", { name })}
                </label>
                <input
                  id={fieldId(key)}
                  data-testid="tv-link-url"
                  type="text"
                  readOnly
                  value={addressOf(link.code)}
                  onFocus={(e) => e.currentTarget.select()}
                  className="input ph-no-capture min-h-11 w-full min-w-0 truncate font-mono text-xs"
                />
                {/* The field above holds the full URL for Copy and for a select-all, but it cannot wrap, so at 320 it cuts the address
                    before the code. This line is the same address as a person reads it off the page and types on a TV's browser. It is
                    hidden from assistive technology because the field is the same value, named and focusable. */}
                {parts === null ? null : (
                  <p
                    data-testid="tv-link-text"
                    aria-hidden="true"
                    className="ph-no-capture mt-1.5 font-mono text-sm text-slate-700 [overflow-wrap:anywhere]"
                  >
                    {parts.lead}
                    <strong className="font-bold text-slate-900">{link.code}</strong>
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-600">{msg("tvScreens.linkHint")}</p>
              </div>
              <div className="flex min-w-0 flex-wrap gap-2">
                <button type="button" data-testid="tv-copy" onClick={() => copy(key, link.code)} className={BTN}>
                  {copied === key ? msg("tvScreens.copied") : msg("tvScreens.copy")}
                </button>
                <button
                  type="button"
                  data-testid="tv-qr-toggle"
                  aria-expanded={qrKey === key}
                  onClick={() => toggleQr(key, link.code)}
                  className={BTN}
                >
                  <QrCode aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  {qrKey === key ? msg("tvScreens.hideQr") : msg("tvScreens.showQr")}
                </button>
                <a
                  data-testid="tv-open"
                  href={addressOf(link.code)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={msg("tvScreens.openAria", { name })}
                  className={`${BTN} ph-no-capture`}
                >
                  <ExternalLink aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={1.75} />
                  {msg("tvScreens.open")}
                </a>
              </div>
              {qrKey === key ? (
                // White under the symbol: a QR scans dark on light. The address is on the page already; this is a phone's way to carry it.
                <div data-testid="tv-qr" className="ph-no-capture mx-auto w-full max-w-[24rem] min-w-0 rounded-xl bg-white p-3 ring-1 ring-purple-100">
                  {symbol === undefined || symbol === "failed" ? (
                    <SeaznQrPlaceholder maxSize={PHONE_HANDOVER_QR_MAX_PX} modules={null} />
                  ) : (
                    <SeaznQrImage qr={symbol} alt={msg("tvScreens.qrAlt")} testId="tv-qr-image" sensitive maxSize={PHONE_HANDOVER_QR_MAX_PX} />
                  )}
                </div>
              ) : null}
              {kind !== "court" ? null : (
                <label className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-purple-100 bg-white p-3">
                  <input
                    type="checkbox"
                    role="switch"
                    data-testid="tv-scoring-qr"
                    checked={tapped !== null && tapped.key === key ? tapped.on : link.scoring_qr}
                    disabled={busy !== null}
                    aria-labelledby={labelId(key)}
                    aria-describedby={helpId(key)}
                    onChange={(e) => setScoring(key, link, e.currentTarget.checked)}
                    className="mt-0.5 h-5 w-5 flex-none accent-purple-600"
                  />
                  <span className="min-w-0">
                    <span id={labelId(key)} className="block text-sm font-medium text-slate-800">
                      {msg("tvScoringQr.label")}
                    </span>
                    <span id={helpId(key)} className="mt-0.5 block text-xs text-slate-600">
                      {msg("tvScoringQr.help")}
                    </span>
                  </span>
                </label>
              )}
              {kind === "slideshow" ? divisionBoxes() : null}
              <div className="flex min-w-0 flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="tv-regenerate"
                  disabled={busy !== null}
                  onClick={() => setPending({ key, kind: "regenerate" })}
                  className={BTN}
                >
                  {msg("tvScreens.regenerate")}
                </button>
                <button
                  type="button"
                  data-testid="tv-revoke"
                  disabled={busy !== null}
                  onClick={() => setPending({ key, kind: "revoke" })}
                  className="btn btn-danger min-h-11 flex-1 basis-28 text-xs"
                >
                  {msg("tvScreens.revoke")}
                </button>
              </div>
              {question(key, link)}
            </div>
          </>
        )}
      </li>
    );
  }

  return (
    <section data-testid="tv-screens" className="min-w-0 space-y-6">
      <div className="max-w-prose space-y-1">
        <p className="text-sm text-slate-700">{msg("tvScreens.intro")}</p>
        <p className="text-xs text-slate-600">{msg("tvScreens.hint.links")}</p>
      </div>
      {failed ? (
        <p data-testid="tv-error" role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-600">
          {msg("tvScreens.error")}
        </p>
      ) : null}
      {/* "Link copied" read out, not only shown: the button's own words change silently for a screen reader. */}
      <span data-testid="tv-copy-status" role="status" className="sr-only">
        <span key={copies}>{copied !== null ? msg("tvScreens.copied") : ""}</span>
      </span>
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-700">{msg("tvScreens.courts.heading")}</h2>
        {screens.courts.length === 0 ? (
          <div data-testid="tv-courts-empty" className="rounded-xl border border-dashed border-purple-200 bg-purple-50/40 p-4 text-sm text-slate-700">
            <p>{msg("tvScreens.courts.empty")}</p>
            <Link href={scheduleHref} className="btn btn-ghost mt-3 min-h-11 text-xs">
              {msg("tvScreens.courts.emptyCta")}
            </Link>
          </div>
        ) : (
          <ul className={ROWS}>
            {screens.courts.map((c) =>
              card(c.court_id, msg("tvScreens.court.title", { court: c.court_name }), c.venue_name, courtName(c), c.link, "court"),
            )}
          </ul>
        )}
      </div>
      <ul className={ROWS}>
        {card(WALL, msg("tvScreens.wall.title"), null, msg("tvScreens.wall.title"), screens.wall, "wall")}
        {card(SLIDESHOW, msg("tvScreens.slideshow.title"), null, msg("tvScreens.slideshow.title"), screens.slideshow?.link ?? null, "slideshow")}
      </ul>
    </section>
  );
}
