// RT (lane-close fix, ruled 2026-09-29), as the per-sport overlay T2 rewired it: the PRODUCER half of the overlay's
// realtime seam. Every host's stage hands the live module (`useOverlayLive`) the target its door and mint read — the
// purpose is no longer a prop, because every overlay host mints under the overlay purpose (`mintOverlayToken`). The OBS
// page passes the signed key from the URL the organiser copied; the compositor's page its relay access; the phone's its
// door key. `overlay-token-mint.test.ts` proves each target becomes the token request, and `route-hosts.test.ts` that
// the route answers each.
//
// `environment: "node"`: rendered with `renderToStaticMarkup`. The hook still RUNS during a server render — only its
// effects do not — so wrapping it records exactly what the stage passes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const seen = vi.hoisted(() => ({ calls: [] as { opts: Record<string, unknown>; overrides: unknown }[] }));
vi.mock("../live/use-overlay-live", async (importOriginal) => {
  const real = await importOriginal<typeof import("../live/use-overlay-live")>();
  return {
    ...real,
    useOverlayLive: (...args: Parameters<typeof real.useOverlayLive>) => {
      seen.calls.push({ opts: args[0] as unknown as Record<string, unknown>, overrides: args[1] });
      return real.useOverlayLive(...args);
    },
  };
});

import { OverlayStage, PhoneOverlayStage, type OverlayStageProps } from "../overlay-stage";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";

const INITIAL: OverlayLiveData = { status: "in_play", summary: null, outcome: null, lastSeq: 7, venueTz: "UTC" };
function props(extra: Partial<OverlayStageProps> = {}): OverlayStageProps {
  return {
    fixtureId: "f1",
    initial: INITIAL,
    realtime: false,
    sportKey: "football",
    sides: [
      { id: "home", name: "Home XI" },
      { id: "away", name: "Away XI" },
    ],
    startLabel: null,
    dict: {},
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...extra,
  };
}

beforeEach(() => {
  seen.calls = [];
});

describe("every host's stage hands the live module its target (T2)", () => {
  // The expected targets are typed per door (§6.7), never read back from the stage.
  const ROWS: [string, () => void, Record<string, unknown>][] = [
    ["phone (host=phone, door key)", () => renderToStaticMarkup(<PhoneOverlayStage {...props({ host: "phone", overlayKey: "PHONE-K" })} />),
      { fixtureId: "f1", host: "phone", overlayKey: "PHONE-K", seedLastSeq: 7 }],
    ["browser with the OBS key", () => renderToStaticMarkup(<OverlayStage {...props({ overlayKey: "KEY-f1" })} />),
      { fixtureId: "f1", host: "browser", overlayKey: "KEY-f1", seedLastSeq: 7 }],
    ["browser keyless", () => renderToStaticMarkup(<OverlayStage {...props()} />),
      { fixtureId: "f1", host: "browser", seedLastSeq: 7 }],
    ["compositor (dormant path), relay access", () =>
      renderToStaticMarkup(<OverlayStage {...props({ host: "compositor", relay: { sid: "s1", st: "t1" } })} />),
      { fixtureId: "f1", host: "compositor", relay: { sid: "s1", st: "t1" }, seedLastSeq: 7 }],
  ];

  for (const [name, render, want] of ROWS) {
    it(name, () => {
      render();
      expect(seen.calls.length, "premise — the stage called the hook").toBeGreaterThan(0);
      for (const call of seen.calls) expect(call.opts).toEqual(want);
    });
  }

  it("the org's `realtime` changes nothing the stage asks with: the token route decides", () => {
    renderToStaticMarkup(<OverlayStage {...props({ realtime: true, overlayKey: "KEY-f1" })} />);
    renderToStaticMarkup(<OverlayStage {...props({ realtime: false, overlayKey: "KEY-f1" })} />);
    expect(seen.calls).toHaveLength(2);
    expect(seen.calls[0]!.opts).toEqual(seen.calls[1]!.opts);
  });

  it("a page passes no overrides; the test-only liveDeps reach the hook as they are", () => {
    const deps = { setTitle: () => {} };
    renderToStaticMarkup(<OverlayStage {...props()} />);
    renderToStaticMarkup(<OverlayStage {...props({ liveDeps: deps })} />);
    expect(seen.calls[0]!.overrides).toBeUndefined();
    expect(seen.calls[1]!.overrides).toBe(deps);
  });
});
