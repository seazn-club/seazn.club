// The organiser's plan-limit strip, rendered (plan limits PR 2, task B4). `lib/plan-cap-notice*.test.ts` own WHAT is said; this file owns
// what reaches the screen: the strip, its tone, the one stressed figure, the one offer (UpgradeGate's - the Event Pass included) and
// the nothing-to-say case. Rendered through react-dom/server (the suite runs in the node environment and the strip has no effects).
//
// The expected sentences are put together from the dictionaries and the platform's formatters here, never read back from the strip.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps, ReactNode } from "react";
import { DictProvider } from "@/components/i18n/dict-provider";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { PlanCapNotice } from "@/components/plan-cap-notice";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import { formatMoneyExact } from "@/lib/format-money-exact";
import { formatMinor } from "@/lib/currency";
import { lowestPassRung } from "@/lib/pass-ladder";
import type { PlanCapNotice as Notice } from "@/lib/plan-cap-notice";
import type { Dict } from "@/lib/i18n-constants";
import type { ViewerPlan } from "@/lib/viewer-plan";

vi.mock("next/navigation", () => ({ usePathname: () => "/o/riverside/c/summer-league/d/open" }));

const EN = enUi as unknown as Record<string, string>;
const ES = esUi as unknown as Record<string, string>;
const NONE: Notice = { limit: { kind: "none" }, waiting: { kind: "none" } };
const CAP = 32;
const MAX = 4096;

function render(
  notice: Notice,
  opts: { locale?: "en" | "es"; viewerPlan?: ViewerPlan; pass?: boolean; layout?: Partial<ComponentProps<typeof CompetitionPassProvider>>; waitingHref?: string | null } = {},
): string {
  const node: ReactNode = (
    <DictProvider dict={(opts.locale === "es" ? esUi : enUi) as unknown as Dict} locale={opts.locale ?? "en"}>
      {opts.pass === undefined && opts.layout === undefined ? (
        <PlanCapNotice notice={notice} viewerPlan={opts.viewerPlan ?? "community"} waitingHref={opts.waitingHref} />
      ) : (
        <CompetitionPassProvider passKey={null} paidPlan={false} currency="usd" lockReason={null} {...opts.layout}>
          <PlanCapNotice notice={notice} viewerPlan={opts.viewerPlan ?? "community"} waitingHref={opts.waitingHref} />
        </CompetitionPassProvider>
      )}
    </DictProvider>
  );
  return renderToStaticMarkup(node);
}

const tag = (html: string, testid: string): string | null => html.match(new RegExp(`<[a-z]+[^>]*data-testid="${testid}"[^>]*>`))?.[0] ?? null;
const text = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'");

describe("nothing to say draws nothing", () => {
  it("the empty notice renders no markup at all (not an empty box)", () => {
    expect(render(NONE)).toBe("");
  });

  it("a notice whose only line is a plan-less 'none' with people NOT waiting stays empty too", () => {
    expect(render({ limit: { kind: "none" }, waiting: { kind: "none" } }, { locale: "es" })).toBe("");
  });
});

describe("the limit lines", () => {
  it("near the plan's own limit: the sentence, an amber strip, no offer pill (the sentence names what Pro raises it to)", () => {
    const html = render({ limit: { kind: "near", held: 26, cap: CAP, max: MAX, saving: null }, waiting: { kind: "none" } });
    expect(tag(html, "plan-cap-limit")).toContain('data-tone="soon"');
    expect(text(html)).toBe(EN["planCap.near.other"]!.replace("{n}", "26").replace("{cap}", "32").replace("{max}", MAX.toLocaleString("en")));
    expect(html).not.toContain("plan-cap-offer");
    expect(html).not.toContain("plan-cap-room");
  });

  it("the saving is stressed once, as the money exactly as printed in the sentence", () => {
    const html = render({
      limit: { kind: "near", held: 26, cap: CAP, max: MAX, saving: { fromBps: 500, toBps: 300, savingMinor: 800, currency: "gbp" } },
      waiting: { kind: "none" },
    });
    const money = formatMoneyExact(800, "gbp", "en");
    expect(html.match(/<strong[^>]*>([^<]*)<\/strong>/g), "exactly one stressed figure").toEqual([`<strong class="font-semibold">${money}</strong>`]);
    expect(text(html)).toContain(money);
  });

  it("at the plan's own limit: the full tone, the sentence, and ONE offer - UpgradeGate's pill, carrying the key the doors refuse on", () => {
    const html = render({ limit: { kind: "at", cap: CAP, waiting: 0, offer: "upgrade" }, waiting: { kind: "none" } });
    expect(tag(html, "plan-cap-limit")).toContain('data-tone="full"');
    expect(text(html)).toContain(EN["planCap.at"]!.replace("{cap}", "32"));
    expect(html.match(/data-feature="entrants\.per_division\.max"/g), "one gate, no second offer").toHaveLength(1);
    expect(text(html)).toContain(EN["planCap.raise"]!);
    expect(html).toContain("plan-cap-offer");
  });

  it("the Event Pass stays offered where UpgradeGate offers it (a competition, no pass yet): the pill's link is the competition's upgrade page", () => {
    const html = render({ limit: { kind: "at", cap: CAP, waiting: 0, offer: "upgrade" }, waiting: { kind: "none" } }, { pass: true });
    expect(html).toContain('href="/o/riverside/c/summer-league/upgrade?feature=entrants.per_division.max"');
  });

  it("a limit that is not the plan's figure offers nothing", () => {
    for (const limit of [
      { kind: "specialAt", cap: 40, waiting: 0 },
      { kind: "formatAt", max: MAX, waiting: 0 },
      { kind: "onlineAt", max: 256, waiting: 0 },
      { kind: "specialNear", held: 39, cap: 40 },
      { kind: "formatNear", held: 3300, max: MAX },
      { kind: "onlineNear", held: 210, max: 256 },
    ] as const) {
      const html = render({ limit, waiting: { kind: "none" } });
      expect(html, limit.kind).toContain("plan-cap-limit");
      expect(html, `${limit.kind}: no offer`).not.toContain("plan-cap-offer");
      expect(html, `${limit.kind}: no gate`).not.toContain("data-feature");
    }
  });

  // Plan limits PR 4, D8 fix 1 (review M1): Pro holds 64, so a Pro organisation AT its limit is a "specialAt" line (the figure is not
  // Community's own) - and the Event Pass holds more, so it is offered the pass there, and only there.
  it("a Pro organisation at its own limit is offered the Event Pass, and the pill goes to the pass, never to Pro", () => {
    const at = { limit: { kind: "specialAt", cap: 64, waiting: 0 }, waiting: { kind: "none" } } as const;
    const html = render(at, { viewerPlan: "pro", layout: { viewerPlan: "pro" } });
    expect(html).toContain("plan-cap-offer");
    expect(html).toContain('href="/o/riverside/c/summer-league/upgrade?feature=entrants.per_division.max"');
    expect(html).toContain(EN["pass.entry.buy"]!.replace("{price}", formatMinor(lowestPassRung("usd").amountMinor, "usd")));
    expect(html).not.toMatch(/Upgrade|Go Pro/);
    expect(html.match(/data-feature="entrants\.per_division\.max"/g), "one gate, no second offer").toHaveLength(1);
  });

  it("the offer is the pass alone: nothing for a Pro organisation with no pass left to sell, a held pass, a plan above Pro, or the near band", () => {
    const at = { limit: { kind: "specialAt", cap: 64, waiting: 0 }, waiting: { kind: "none" } } as const;
    const near = { limit: { kind: "specialNear", held: 52, cap: 64 }, waiting: { kind: "none" } } as const;
    const cases: [string, Notice, Parameters<typeof render>[1]][] = [
      ["Pro, nothing left to sell (paid_plan)", at, { viewerPlan: "pro", layout: { viewerPlan: "pro", paidPlan: true, sellableRungs: [] } }],
      ["a pass held, bigger than Pro", at, { viewerPlan: "community", layout: { viewerPlan: "community", passKey: "event_pass", passAbovePro: true } }],
      ["Enterprise", at, { viewerPlan: "enterprise", layout: { viewerPlan: "enterprise", paidPlan: true, sellableRungs: [] } }],
      ["Pro, near its limit (a line, not an offer)", near, { viewerPlan: "pro", layout: { viewerPlan: "pro" } }],
      ["Community at a special limit (no pass offer from the plan side)", at, { viewerPlan: "community", layout: { viewerPlan: "community" } }],
    ];
    for (const [name, notice, opts] of cases) {
      const html = render(notice, opts);
      expect(html, `${name}: still says the limit`).toContain("plan-cap-limit");
      expect(html, `${name}: no offer`).not.toContain("plan-cap-offer");
    }
    expect(cases.length, "anti-vacuity: every shape was drawn").toBe(5);
  });

  it("a field past the format's maximum is the red tone: Start will refuse it", () => {
    const html = render({ limit: { kind: "formatOver", held: MAX + 3, max: MAX }, waiting: { kind: "none" } });
    expect(tag(html, "plan-cap-limit")).toContain('data-tone="over"');
  });

  it("at the limit with people waiting, the count of who is waiting rides the same strip", () => {
    const html = render({ limit: { kind: "at", cap: CAP, waiting: 3, offer: "upgrade" }, waiting: { kind: "none" } });
    expect(tag(html, "plan-cap-waiting")).not.toBeNull();
    expect(text(html)).toContain(EN["planCap.atWaiting.other"]!.replace("{count}", "3"));
    const one = render({ limit: { kind: "at", cap: CAP, waiting: 1, offer: "upgrade" }, waiting: { kind: "none" } });
    expect(text(one)).toContain(EN["planCap.atWaiting.one"]!.replace("{count}", "1"));
  });
});

describe("room again, people still waiting", () => {
  it("its own info strip, nothing offered, on every plan - and it stands alone when no limit line is drawn", () => {
    const notice: Notice = { limit: { kind: "none" }, waiting: { kind: "room", waiting: 3 } };
    for (const viewerPlan of ["community", "pro", "enterprise", "unknown"] as const) {
      const html = render(notice, { viewerPlan });
      expect(tag(html, "plan-cap-room"), viewerPlan).toContain('data-tone="info"');
      // No link given: the sentence and what to do about it, as plain words.
      expect(text(html), viewerPlan).toBe(`${EN["planCap.roomWaiting.other"]!.replace("{count}", "3")} ${EN["planCap.roomAction.other"]!}`);
      expect(html, viewerPlan).not.toContain("plan-cap-limit");
      expect(html, viewerPlan).not.toContain("data-feature");
    }
  });

  it("the room line points at the waiting list where the Promote control is (and only the room line does)", () => {
    const href = "/o/riverside/c/summer-league/registration?tab=registrants&division_id=d1&status=waitlisted";
    const room = render({ limit: { kind: "none" }, waiting: { kind: "room", waiting: 3 } }, { waitingHref: href });
    expect(room).toContain(`href="${href.replaceAll("&", "&amp;")}"`); // the markup escapes the ampersands
    expect(tag(room, "plan-cap-waiting-link")).not.toBeNull();
    expect(text(room)).toBe(`${EN["planCap.roomWaiting.other"]!.replace("{count}", "3")} ${EN["planCap.roomAction.other"]!}`);
    // The link IS the action sentence ("Promote them from the waiting list."), not a second line after it.
    expect(room.match(/<a [^>]*data-testid="plan-cap-waiting-link"[^>]*>([^<]*)<\/a>/)?.[1]).toBe(EN["planCap.roomAction.other"]);
    const one = render({ limit: { kind: "none" }, waiting: { kind: "room", waiting: 1 } }, { waitingHref: href });
    expect(text(one)).toBe(`${EN["planCap.roomWaiting.one"]!.replace("{count}", "1")} ${EN["planCap.roomAction.one"]!}`);
    // No href given: the sentence and its action as plain words, no dead link.
    expect(render({ limit: { kind: "none" }, waiting: { kind: "room", waiting: 3 } })).not.toContain("plan-cap-waiting-link");
    // The at-the-limit line carries the count of who waits, not a link: there is no room to promote into.
    const at = render({ limit: { kind: "at", cap: CAP, waiting: 3, offer: "upgrade" }, waiting: { kind: "none" } }, { waitingHref: href });
    expect(at).not.toContain("plan-cap-waiting-link");
  });

  it("beside a near line, both strips are drawn, the limit first", () => {
    const html = render({ limit: { kind: "near", held: 26, cap: CAP, max: MAX, saving: null }, waiting: { kind: "room", waiting: 2 } });
    expect(html.indexOf("plan-cap-limit")).toBeGreaterThan(-1);
    expect(html.indexOf("plan-cap-room")).toBeGreaterThan(html.indexOf("plan-cap-limit"));
  });
});

describe("another language", () => {
  it("Spanish prints its own sentences (and nothing English leaks into the strip)", () => {
    const html = render({ limit: { kind: "at", cap: CAP, waiting: 2, offer: "upgrade" }, waiting: { kind: "none" } }, { locale: "es" });
    expect(text(html)).toContain(ES["planCap.at"]!.replace("{cap}", "32"));
    expect(text(html)).toContain(ES["planCap.atWaiting.other"]!.replace("{count}", "2"));
    expect(text(html)).not.toContain(EN["planCap.at"]!.replace("{cap}", "32"));
  });
});
