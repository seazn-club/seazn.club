// R31 keep-pin (per-sport overlay T7; owner ruling 2026-11-30, root's condition (b)): "keep Camera only (no score) under Go
// live, unchanged". T7 deleted Score timing, the template pick and the composed branch's summary around the Phone tab's
// mode choice, and none of that may take the choice itself with it. This file pins what is left standing: with the score
// available, `stored "passthrough"` draws the Camera-only note and a toggle that offers the score back, and
// `stored "composed"` draws the toggle that offers Camera only — and no note.
//
// Its own file because it mocks `@/lib/stream-settings` — the real module spread, `SCORE_CHOICE_OFFERED: true`, the flag
// that is false in production since Stage A (2026-11-30) — and a `vi.mock` is file-wide. With the real flag, Stage A's own
// describe in `fixture-stream-panel.test.tsx` runs unchanged and asserts the choice is NOT drawn.
//
// Sport: not applicable — the choice reads no sport (`score.sportKey` is carried, never branched on, here).
import { describe, expect, it, vi } from "vitest";
import { expandWithHooks, propsOf, textOf, walk } from "@/components/__tests__/_hook-harness";
import { messages } from "@/lib/messages";
import { CREDIT_REUSE_HOURS, FREE_RESTARTS_PER_WINDOW, MAX_DURATION_MINUTES } from "@/server/relay/config";
import { PhoneTabBody, type PhoneScore, type PhoneTabBodyProps } from "@/components/v2/fixture-stream-panel";

vi.mock("@/lib/stream-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stream-settings")>()),
  SCORE_CHOICE_OFFERED: true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/div",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

const PHONE: NonNullable<PhoneTabBodyProps["phone"]> = {
  code: { issuedAt: "2026-09-14T11:00:00.000Z", state: "active", endCause: null },
  phone: {
    present: true, silent: false, notResponding: false, model: "Pixel 8", appVersion: "capture/2", mode: "operator", state: "paired", notReady: null,
    notReadyShown: false, health: null, startFailed: null, pairedAt: "2026-09-14T11:05:00.000Z", lastBeatAt: "2026-09-14T11:59:55.000Z", elapsedMs: 5_000,
    beat: { battery: null, bitrateKbps: null, delivery: null, thermal: null, dataUsedMB: null }, farPoll: false,
  },
  destination: null, lastTakeover: null, auto: null, legacy: false, finished: false, session: null, court: null,
};
const BODY: PhoneTabBodyProps = {
  fixtureId: "f-1", view: null, balance: 3, targets: { status: "ok", list: [] }, busy: false, createError: null, checkoutError: null,
  selectedTargetId: null, phone: PHONE, code: { status: "ok", text: '{"v":2,"tok":"t"}', image: null }, codeOpen: true, now: new Date("2026-09-14T12:00:00Z"),
  copied: false, showBuy: false, planGate: false, stopFailed: false, checkoutOpen: false, currency: "gbp", split: null, monthlyAllowance: 0,
  restart: null, youtube: null, pickFailed: false, costs: null, phoneLostMinutes: 20, autoStopMinutes: 3, pasteCodeShown: false, autoPending: null,
  autoFailed: false, takeoverDismissedAt: null, tz: "Europe/London", onToggleAuto: () => {}, onDismissTakeover: () => {}, onSelectTarget: () => {},
  onPickAnother: () => {}, pickerOpenSignal: 0, onRetryTargets: () => {}, onGoLive: () => {}, safetyNotice: false, onDismissSafety: () => {},
  onStop: () => {}, onCancel: () => {}, onBuy: () => {}, onAgain: () => {}, onCopy: () => {}, onToggleCode: () => {}, onReissue: () => {},
  onRetryCode: () => {}, qrFailed: false, onRetryQr: () => {}, onShowBuy: () => {}, onTileIntent: () => {},
  score: { available: true, stored: null, sportKey: "football", modeFailed: false, onMode: () => {} },
  replayActions: { deleting: null, failed: null, gone: new Set(), onDelete: () => {}, downloading: null, downloadFailed: null, onDownload: () => {} },
};

function drawn(score: Partial<PhoneScore>) {
  const tree = walk(expandWithHooks(PhoneTabBody, { ...BODY, score: { ...BODY.score, ...score } }));
  const byId = (id: string) => tree.filter((e) => propsOf(e)["data-testid"] === id);
  return { byId, ready: byId("stream-ready").length };
}

describe("R31: Camera only is still the Phone tab's choice (the flag doing what Stage A left it)", () => {
  it("score available, counted 2: passthrough → the note + a toggle to composed; composed → a toggle to passthrough, no note", () => {
    const rows = [
      { stored: "passthrough", note: 1, to: "composed" },
      { stored: "composed", note: 0, to: "passthrough" },
    ] as const;
    let checked = 0;
    for (const row of rows) {
      const got = drawn({ stored: row.stored });
      expect(got.ready, `premise: ${row.stored} is drawn at Ready`).toBe(1);
      expect(got.byId("stream-camera-only"), `${row.stored}: the Camera-only note`).toHaveLength(row.note);
      const toggles = got.byId("stream-mode-toggle");
      expect(toggles, `${row.stored}: one toggle`).toHaveLength(1);
      expect(propsOf(toggles[0]!)["data-to"], `${row.stored}: it offers the other mode`).toBe(row.to);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
  });

  it("the toggle asks the panel for the other mode, and is the only thing that does", () => {
    const asked: string[] = [];
    const toggle = drawn({ stored: "passthrough", onMode: (m) => asked.push(m) }).byId("stream-mode-toggle")[0]!;
    (propsOf(toggle).onClick as () => void)();
    expect(asked).toEqual(["composed"]);
    asked.length = 0;
    const back = drawn({ stored: "composed", onMode: (m) => asked.push(m) }).byId("stream-mode-toggle")[0]!;
    (propsOf(back).onClick as () => void)();
    expect(asked).toEqual(["passthrough"]);
  });

  it("…the positive pair: no score on offer (a sport with no overlay) draws neither the note nor the toggle", () => {
    const got = drawn({ available: false, stored: "passthrough" });
    expect(got.ready, "premise: Ready is drawn").toBe(1);
    expect(got.byId("stream-camera-only")).toHaveLength(0);
    expect(got.byId("stream-mode-toggle")).toHaveLength(0);
  });

  it("a failed mode save is still told to the organiser", () => {
    expect(drawn({ stored: "passthrough", modeFailed: true }).byId("stream-mode-error")).toHaveLength(1);
    expect(drawn({ stored: "passthrough", modeFailed: false }).byId("stream-mode-error")).toHaveLength(0);
  });
});

// Walkthrough #133: the composed mode exists only behind the flag this file turns on, so its half of the rule is pinned here.
describe("#133: the charge and free-restart sentence is passthrough's only; the cap is said in every mode", () => {
  it("composed says the cap only, passthrough says both (counted 3)", () => {
    const cap = messages["stream.rules.cap"].replace("{length}", `${MAX_DURATION_MINUTES / 60} hours`);
    const charge = messages["stream.rules.charge.other"]
      .replace("{window}", `${CREDIT_REUSE_HOURS} hours`)
      .replace("{count}", String(FREE_RESTARTS_PER_WINDOW));
    let checked = 0;
    for (const [what, score, said] of [
      ["composed, chosen", { stored: "composed" }, cap],
      ["passthrough, chosen", { stored: "passthrough" }, `${cap} ${charge}`],
      ["composed chosen but not available here: the camera streams", { stored: "composed", available: false }, `${cap} ${charge}`],
    ] as const) {
      const got = drawn(score);
      expect(got.ready, `premise: ${what} is drawn at Ready`).toBe(1);
      expect(textOf(got.byId("stream-rules")[0]!).replace(/\s+/g, " ").trim(), what).toBe(said);
      checked++;
    }
    expect(checked).toBe(3);
  });
});
