// Event Pass client state (v3/07 §3, task 16). The competition layout resolves
// `competition_passes` once and provides the answer; islands read it with
// usePassActive(). Rendered through react-dom/server (node env, no DOM), the
// same way dict-provider.test.tsx exercises the other console context.
//
// The contract that matters to callers is the DEFAULT: org-level pages never
// mount this provider, and a gate rendering there must keep behaving exactly as
// it does today. So "outside a competition" has to read as `false`, not throw
// and not undefined.
import { describe, expect, it } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CompetitionPassProvider,
  usePassActive,
  usePassCurrency,
  usePassGateState,
  usePassLine,
  usePassLockReason,
  usePassRung,
  useLimitStep,
  useProSale,
  usePassDiscountPercent,
  CompetitionPassRowScope,
  mergeSale,
  parseSalePercents,
  type SaleTerms,
} from "@/components/competition-pass-provider";
import { onSale } from "@/lib/on-sale";
import { PASS_KEYS } from "@/lib/currency";
import { passLineText, type PassLine } from "@/lib/event-pass-dates";

function Probe() {
  return <span id="p">{`pass:${usePassActive()}`}</span>;
}

function StateProbe() {
  return <span id="s">{`state:${usePassGateState()}`}</span>;
}

function RungProbe() {
  return <span id="r">{`rung:${usePassRung()}`}</span>;
}

function CurrencyProbe() {
  return <span id="c">{`currency:${usePassCurrency()}`}</span>;
}

function ReasonProbe() {
  return <span id="lr">{`reason:${usePassLockReason()}`}</span>;
}

describe("CompetitionPassProvider / usePassActive", () => {
  it("defaults to false outside a competition, without throwing", () => {
    // An UpgradeGate on /o/[orgSlug]/settings/billing has no provider above it.
    // Unlike useT(), that is a normal place to render — never a wiring bug — so
    // the hook must answer rather than blow up the page.
    expect(renderToStaticMarkup(<Probe />)).toContain("pass:false");
  });

  it("reports true inside a competition the org holds a pass for", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass">
        <Probe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("pass:true");
  });

  it("reports false inside a competition with no pass", () => {
    // The control arm: without it the assertion above would still pass if the
    // hook simply answered true once a provider existed.
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey={null}>
        <Probe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("pass:false");
  });

  it("keeps answering the pass-ROW question under a paid plan", () => {
    // usePassActive() is still "is there a competition_passes row", never
    // "should the gate offer a pass". Collapsing the two here would make the
    // hook lie to any future caller that asks about the purchase itself.
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass" paidPlan>
        <Probe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("pass:true");
  });

  it("reaches islands nested arbitrarily deep", () => {
    // Gates render several levels under the layout (page → card → toolbar), so
    // the value has to travel by context, not by prop drilling one level.
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass">
        <div>
          <section>
            <Probe />
          </section>
        </div>
      </CompetitionPassProvider>,
    );
    expect(html).toContain("pass:true");
  });
});

// The gate does not want two booleans, it wants ONE answer about which upsell
// is honest here. Deciding that in the hook means the precedence — a paid plan
// makes the pass moot, exactly as lib/entitlements.ts decides it — is written
// down once instead of at every gate.
describe("usePassGateState", () => {
  const state = (node: ReactNode) => renderToStaticMarkup(node);

  it("is 'none' outside a competition", () => {
    expect(state(<StateProbe />)).toContain("state:none");
  });

  it("is 'none' for a community org with no pass", () => {
    const html = state(
      <CompetitionPassProvider passKey={null} paidPlan={false}>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:none");
  });

  it("is 'held' for a community org that bought the pass", () => {
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan={false}>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:held");
  });

  it("is 'paid_plan' for a paid org with no pass", () => {
    const html = state(
      <CompetitionPassProvider passKey={null} paidPlan>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:paid_plan");
  });

  it("prefers 'paid_plan' when the org holds a pass AND a paid plan", () => {
    // Buy a pass, then upgrade: the row survives the upgrade. The resolver
    // stops consulting the pass at that point, so the pass can no longer be
    // the reason anything is blocked.
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:paid_plan");
  });

  it("defaults paidPlan to false when the prop is omitted", () => {
    // The safe default: a caller that forgets the plan gets today's behaviour
    // (offer the pass), never a silently suppressed upsell for a paying org.
    const html = state(
      <CompetitionPassProvider passKey={null}>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:none");
  });

  // v17 gap #301. "held" used to mean nothing more than "a row exists", so a
  // pass whose competition had finished — one the resolver had ALREADY stopped
  // honouring (SPEC-4 §7) — read identically to one still applying, and every
  // gate under this provider said "Event Pass active" to an org back on
  // Community caps.
  it("is 'ended' when a pass is held and locked", () => {
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan={false} lockReason="terminal">
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:ended");
  });

  it("is 'held' — not 'ended' — when a pass is held and nothing locked it", () => {
    // The control arm: without it the case above would still pass if the hook
    // simply answered "ended" to every held pass.
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan={false} lockReason={null}>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:held");
  });

  it("defaults lockReason to null when the prop is omitted — existing call sites keep meaning 'held'", () => {
    // Same safe-default contract as paidPlan, the other way round: a caller
    // that forgets this prop must not have a live pass silently declared dead.
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan={false}>
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:held");
  });

  it("prefers 'paid_plan' over an ended pass — the plan still wins over everything", () => {
    // Precedence is decided in ONE place. A paid org's gate was closed by its
    // PLAN's ceiling, so neither "held" nor "ended" may explain it.
    const html = state(
      <CompetitionPassProvider passKey="event_pass" paidPlan lockReason="expired">
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:paid_plan");
  });

  it("is 'closed' for a lock reason with no pass row — never 'ended' (#376)", () => {
    // This case used to be pinned as `none`, on the reading that a lock needs a
    // purchase to lock. It does not: the lock is a fact about the COMPETITION,
    // and `none` put the buy chip on a sale the checkout answers with 410 Gone.
    // Still not `ended` either — nothing was bought, so there is no purchase to
    // report as stopped, which is exactly the gap `closed` fills. Uses the
    // `expired` arm so both reasons are covered across the two describes.
    const html = state(
      <CompetitionPassProvider passKey={null} lockReason="expired">
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:closed");
  });
});

// #376. The layout INNER-joined through `competition_passes`, so a competition
// with no pass row returned no row at all and `lockReason` was structurally
// unreachable — which made "no pass + locked" look like nonsense input rather
// than the ordinary state of every finished competition nobody bought a pass
// for. With the LEFT JOIN it is reachable, and it needs a name of its own.
describe("usePassGateState — the closed state (#376)", () => {
  const state = (node: ReactNode) => renderToStaticMarkup(node);

  it("is `closed` when the competition is locked and no pass was held", () => {
    const html = state(
      <CompetitionPassProvider
        passKey={null}
        paidPlan={false}
        lockReason="terminal"
        sellableRungs={[]}
      >
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:closed");
  });

  it("is still `none` when nothing is locked and no pass is held", () => {
    // The control arm: `closed` must key on the LOCK, not merely on the absence
    // of a pass, or every community competition on the product goes quiet.
    const html = state(
      <CompetitionPassProvider
        passKey={null}
        paidPlan={false}
        lockReason={null}
        sellableRungs={["event_pass"]}
      >
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:none");
  });

  // A paid plan already suppresses the chip and `paid_plan` is not a lie about
  // a closed competition, so it keeps winning.
  it("yields to paid_plan", () => {
    const html = state(
      <CompetitionPassProvider
        passKey={null}
        paidPlan
        lockReason="terminal"
        sellableRungs={[]}
      >
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:paid_plan");
  });

  it("leaves a HELD locked pass as `ended`", () => {
    // `closed` takes only the no-pass arm. An org that DID buy has a purchase
    // to be told about, and `ended` is the sentence that tells it.
    const html = state(
      <CompetitionPassProvider
        passKey="event_pass"
        paidPlan={false}
        lockReason="expired"
        sellableRungs={[]}
      >
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("state:ended");
  });
});

// The REASON, not just the yes/no (v17 gap #301): the surfaces tell "this
// competition finished" from "the pass ran out", and the wording is not the same
// for both. Named by `passLockReason` server-side — this only carries it.
describe("usePassLockReason", () => {
  it("is null outside a competition", () => {
    expect(renderToStaticMarkup(<ReasonProbe />)).toContain("reason:null");
  });

  it("is null inside a competition whose pass still applies", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass">
        <ReasonProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("reason:null");
  });

  it("surfaces the exact reason the provider was given, both arms", () => {
    // Both arms, because "reports expired" proves nothing if the hook
    // answers expired to everything — the same shape as the bug being
    // fixed, with the literal the other way round.
    for (const reason of ["terminal", "expired"] as const) {
      const html = renderToStaticMarkup(
        <CompetitionPassProvider passKey="event_pass" lockReason={reason}>
          <ReasonProbe />
        </CompetitionPassProvider>,
      );
      expect(html, reason).toContain(`reason:${reason}`);
    }
  });

  it("still reports the reason under a paid plan", () => {
    // Same contract as usePassActive/usePassRung: this answers the PASS's own
    // question. The "what should we say here" precedence stays in
    // usePassGateState, which reports paid_plan for this input.
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass" paidPlan lockReason="terminal">
        <ReasonProbe />
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("reason:terminal");
    expect(html).toContain("state:paid_plan");
  });
});

// The rung, added by v17 #294. `usePassActive()` answers "is there a row" and
// nothing more; with M ($29) and L ($59) both live, every surface that says a
// pass is on and cannot say WHICH one is naming M's product to an L buyer.
describe("usePassRung", () => {
  it("is null outside a competition", () => {
    expect(renderToStaticMarkup(<RungProbe />)).toContain("rung:null");
  });

  it("is null inside a competition that holds no pass", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey={null}>
        <RungProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("rung:null");
  });

  it("reports the rung the competition actually holds", () => {
    // Both arms, because "reports the pass" proves nothing if the hook answers the pass to
    // everything: a competition holding none reports none.
    let checked = 0;
    for (const rung of PASS_KEYS) {
      const html = renderToStaticMarkup(
        <CompetitionPassProvider passKey={rung}>
          <RungProbe />
        </CompetitionPassProvider>,
      );
      expect(html).toContain(`rung:${rung}`);
      const none = renderToStaticMarkup(
        <CompetitionPassProvider passKey={null}>
          <RungProbe />
        </CompetitionPassProvider>,
      );
      expect(none).toContain("rung:null");
      checked++;
    }
    expect(checked, "anti-vacuity: a rung was checked").toBeGreaterThan(0);
  });

  it("still reports the rung under a paid plan", () => {
    // Same contract as usePassActive(): this is the ROW's own question. The
    // "should we offer/advertise it" precedence lives in usePassGateState.
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass" paidPlan>
        <RungProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("rung:event_pass");
  });

  it("agrees with usePassActive in both directions", () => {
    // Two hooks, ONE field — the whole reason the provider carries a rung
    // instead of a boolean beside a rung that can disagree with it.
    const both = (passKey: "event_pass" | null) =>
      renderToStaticMarkup(
        <CompetitionPassProvider passKey={passKey}>
          <Probe />
          <RungProbe />
        </CompetitionPassProvider>,
      );
    expect(both("event_pass")).toContain("pass:true");
    expect(both(null)).toContain("pass:false");
  });
});

// The currency, also #294. `preferredCurrency` is a server resolution (the
// org's subscription, then the switcher cookie, then Accept-Language) and no
// client island can compute any of it — which is why the paywall quoted a
// hardcoded "usd" to a £-paying organiser for as long as it has existed.
describe("usePassCurrency", () => {
  it("is usd outside a competition — today's behaviour, not a crash", () => {
    expect(renderToStaticMarkup(<CurrencyProbe />)).toContain("currency:usd");
  });

  it("defaults to usd when the prop is omitted", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey={null}>
        <CurrencyProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("currency:usd");
  });

  it("carries the currency the org is actually charged in", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey={null} currency="gbp">
        <CurrencyProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("currency:gbp");
  });
});

// The dates (plan C2b). The layout finishes the line on the server; the provider only carries it, and a client island only draws it. The
// default is "no line", like every other fact here: a gate outside a competition says nothing about dates.
describe("usePassLine", () => {
  const running: PassLine = {
    phase: "running",
    soon: false,
    segments: [
      { text: "Ends ", strong: false },
      { text: "11 Jan 2027, 10:05", strong: true },
    ],
  };
  function LineProbe() {
    const line = usePassLine();
    return <span id="l">{line === null ? "line:null" : `line:${line.phase}:${line.soon}:${passLineText(line)}`}</span>;
  }

  it("is null outside a competition, and inside one that was given none", () => {
    expect(renderToStaticMarkup(<LineProbe />)).toContain("line:null");
    expect(
      renderToStaticMarkup(
        <CompetitionPassProvider passKey={null}>
          <LineProbe />
        </CompetitionPassProvider>,
      ),
    ).toContain("line:null");
  });

  it("carries the line it was given, whole", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass" passLine={running}>
        <LineProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("line:running:false:Ends 11 Jan 2027, 10:05");
  });

  it("is not folded into the gate state: the same line under a paid plan still reads as paid_plan", () => {
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey="event_pass" paidPlan passLine={running}>
        <LineProbe />
        <StateProbe />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("line:running");
    expect(html).toContain("state:paid_plan");
  });
});

// The step a plain-text refusal points at (plan limits PR 4, D8 fix 1), through the REAL provider: the layout's answers are the only input.
describe("useLimitStep", () => {
  const step = (props: Partial<ComponentProps<typeof CompetitionPassProvider>>, override?: Parameters<typeof useLimitStep>[0]) => {
    function P() {
      return <span>{`step:${useLimitStep(override)}`}</span>;
    }
    return renderToStaticMarkup(
      <CompetitionPassProvider passKey={null} {...props}>
        <P />
      </CompetitionPassProvider>,
    );
  };

  it("premise: the Event Pass is on sale in the shipped config (the Pro offer below depends on it)", () => {
    expect(onSale("event_pass")).toBe(true);
  });

  it("Community is sent to the plan, Pro with a pass on sale to the pass, Pro with the pass held to a conversation, a held pass to a conversation", () => {
    expect(step({ viewerPlan: "community" })).toContain("step:upgrade");
    expect(step({ viewerPlan: "pro" })).toContain("step:pass");
    // The layout marks a Pro organisation with nothing left to sell (a pass held, or none that beats Pro) as paid_plan, with no rungs.
    expect(step({ viewerPlan: "pro", paidPlan: true, sellableRungs: [] })).toContain("step:contact");
    expect(step({ viewerPlan: "community", passKey: "event_pass", passAbovePro: true })).toContain("step:contact");
  });

  it("a held pass that is not bigger than Pro leaves the plan as the step (the layout says whether it is: passAbovePro)", () => {
    expect(step({ viewerPlan: "community", passKey: "event_pass", passAbovePro: false })).toContain("step:upgrade");
    expect(step({ viewerPlan: "community", passKey: "event_pass" }), "omitted: the safe default, the plan").toContain("step:upgrade");
  });

  it("outside a competition (no provider value) the plan is the step, and a surface that holds the plan itself may say it", () => {
    function Bare() {
      return <span>{`step:${useLimitStep()}`}</span>;
    }
    function Told() {
      return <span>{`step:${useLimitStep("pro")}`}</span>;
    }
    expect(renderToStaticMarkup(<Bare />)).toContain("step:upgrade");
    expect(renderToStaticMarkup(<Told />), "the whole ladder is on sale by default, so a Pro viewer is sent to the pass").toContain("step:pass");
  });

  it("a Pro organisation with an empty ladder is sent to a conversation even when the layout did not mark it paid", () => {
    expect(step({ viewerPlan: "pro", sellableRungs: [] })).toContain("step:contact");
  });
});

// The Pro sale (percent AND length in months, ONE value so a mount cannot quote the percent and forget the length): carried from the layout to
// every gate beneath it. Absent by default, so an org-level page (no provider) and a layout that leaves it out read the list price, exactly as
// before the switch existed; a value with no valid months reads as no sale.
describe("useProSale", () => {
  function SaleProbe() {
    const sale = useProSale();
    return <span>{sale === null ? "sale:null" : `sale:${sale.percent}/${sale.months}`}</span>;
  }
  it("is null with no provider, and null where the provider is mounted without it", () => {
    expect(renderToStaticMarkup(<SaleProbe />)).toContain("sale:null");
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null}><SaleProbe /></CompetitionPassProvider>)).toContain("sale:null");
  });
  it("carries the percent and the length the layout judged, for any stored percent (5, 50, 90) and length (1, 3, 12), and an explicit null stays null", () => {
    let checked = 0;
    for (const [percent, months] of [[5, 1], [50, 3], [90, 12]] as const) {
      expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} proSale={{ percent, months }}><SaleProbe /></CompetitionPassProvider>)).toContain(`sale:${percent}/${months}`);
      checked++;
    }
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} proSale={null}><SaleProbe /></CompetitionPassProvider>)).toContain("sale:null");
    expect(checked).toBe(3);
  });
  it("a percent that arrives with no valid months is read as NO sale, never as a guessed one-month sale", () => {
    for (const bad of [undefined, 0, 13, 1.5]) {
      const sale = { percent: 50, months: bad } as unknown as { percent: number; months: number };
      expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} proSale={sale}><SaleProbe /></CompetitionPassProvider>), String(bad)).toContain("sale:null");
    }
  });
});

// The Event Pass sale's percent (discount switch, Task 3c): carried from the layout to every gate beneath it beside the Pro sale's, absent by
// default so an org-level page (no provider) and a layout that leaves it out read the list price, exactly as before the switch existed.
describe("usePassDiscountPercent", () => {
  function PassSaleProbe() {
    return <span>{`pass-sale:${usePassDiscountPercent()}`}</span>;
  }
  it("is null with no provider, and null where the provider is mounted without it", () => {
    expect(renderToStaticMarkup(<PassSaleProbe />)).toContain("pass-sale:null");
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null}><PassSaleProbe /></CompetitionPassProvider>)).toContain("pass-sale:null");
  });
  it("carries the percent the layout read, for any stored percent (5, 50, 90), and an explicit null stays null", () => {
    let checked = 0;
    for (const percent of [5, 50, 90]) {
      expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} discountPercent={percent}><PassSaleProbe /></CompetitionPassProvider>)).toContain(`pass-sale:${percent}`);
      checked++;
    }
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} discountPercent={null}><PassSaleProbe /></CompetitionPassProvider>)).toContain("pass-sale:null");
    expect(checked).toBe(3);
  });
  it("is its own fact: the Pro sale's percent never reads as the pass's, nor the reverse", () => {
    function Both() {
      return <span>{`pass:${usePassDiscountPercent()} pro:${useProSale()?.percent ?? null}`}</span>;
    }
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} discountPercent={20} proSale={{ percent: 30, months: 1 }}><Both /></CompetitionPassProvider>)).toContain("pass:20 pro:30");
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} proSale={{ percent: 30, months: 1 }}><Both /></CompetitionPassProvider>)).toContain("pass:null pro:30");
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null} discountPercent={20}><Both /></CompetitionPassProvider>)).toContain("pass:20 pro:null");
  });
  it("survives a page's row scope: restating the pass's row for a subtree does not drop the layout's sale", () => {
    expect(
      renderToStaticMarkup(
        <CompetitionPassProvider passKey={null} discountPercent={50}>
          <CompetitionPassRowScope passKey={null} lockReason={null} passLine={null}>
            <PassSaleProbe />
          </CompetitionPassRowScope>
        </CompetitionPassProvider>,
      ),
    ).toContain("pass-sale:50");
  });
});

// The sale terms a competition page shows are read PER REQUEST (billing redesign PR 6, Task 5). The layout is built once and kept while a visitor
// moves between the pages below it, so the percent it carried can be older than the visit: the provider asks `GET /api/billing/sale-percents` on
// mount and on every navigation and merges the answer over what the layout rendered. The merge is pure, so it is asserted here; the effect that
// fetches (a click and a client fetch, which vitest here cannot run) is asserted in the browser by the stale-percent e2e.
describe("mergeSale", () => {
  const ssr: SaleTerms = { proSale: { percent: 35, months: 1 }, passPercent: 20 };

  it("a fetch that has not answered (or failed) keeps the layout's values: the offline first paint", () => {
    expect(mergeSale(ssr, null, true)).toEqual(ssr);
  });

  it("an answer that says what the layout said returns the layout's own object, so the context value does not change mid-hydration", () => {
    // A new object here is a new context value on the first fetch, which client-renders a still-hydrating Suspense boundary and leaves its
    // streamed server copy in the page (the e2e saw two stage cards with one id at 768).
    expect(mergeSale(ssr, { proSale: { percent: 35, months: 1 }, passPercent: 20 }, true)).toBe(ssr);
    const none: SaleTerms = { proSale: null, passPercent: null };
    expect(mergeSale(none, { proSale: null, passPercent: 35 }, false)).toBe(none);
  });

  it("fetched Pro terms replace the layout's, the percent and the length together", () => {
    expect(mergeSale(ssr, { proSale: { percent: 50, months: 3 }, passPercent: 20 }, true).proSale).toEqual({ percent: 50, months: 3 });
  });

  it("the layout kept an old Pro percent: the fetch says there is no sale now, so the merged Pro sale is null", () => {
    expect(mergeSale(ssr, { proSale: null, passPercent: 20 }, true).proSale).toBeNull();
  });

  it("a Pro sale switched on after the layout rendered reaches it: the layout said none, the fetch says 50", () => {
    expect(mergeSale({ proSale: null, passPercent: null }, { proSale: { percent: 50, months: 1 }, passPercent: null }, true).proSale).toEqual({ percent: 50, months: 1 });
  });

  it("the pass percent follows the fetch where the layout had one to sell: a changed percent, and a switched-off sale", () => {
    expect(mergeSale(ssr, { proSale: null, passPercent: 40 }, true).passPercent).toBe(40);
    expect(mergeSale(ssr, { proSale: null, passPercent: null }, true).passPercent).toBeNull();
  });

  it("a pass sale switched on after the layout rendered reaches a competition that IS sellable: the layout said none, the fetch says 20", () => {
    expect(mergeSale({ proSale: null, passPercent: null }, { proSale: null, passPercent: 20 }, true).passPercent).toBe(20);
  });

  it("a competition with NOTHING to sell stays null although the organisation's fetch says 35 (the pass quote is per competition)", () => {
    expect(mergeSale({ proSale: null, passPercent: null }, { proSale: null, passPercent: 35 }, false).passPercent).toBeNull();
  });
});

describe("parseSalePercents", () => {
  const body = (data: unknown) => ({ ok: true, data });

  it("reads the route's answer into the same shape the layout hands the provider", () => {
    expect(parseSalePercents(body({ pro_percent: 50, pro_months: 3, pass_percent: 35 }))).toEqual({ proSale: { percent: 50, months: 3 }, passPercent: 35 });
    expect(parseSalePercents(body({ pro_percent: null, pro_months: null, pass_percent: null }))).toEqual({ proSale: null, passPercent: null });
  });

  it("a Pro percent with no valid length is NO Pro sale, never a guessed one-month sale", () => {
    expect(parseSalePercents(body({ pro_percent: 50, pro_months: null, pass_percent: 35 }))).toEqual({ proSale: null, passPercent: 35 });
  });

  it("an answer that is not the route's (an error body, nothing, the wrong shape) is a failed fetch: null, so the layout's values stand", () => {
    let checked = 0;
    for (const bad of [{ ok: false, error: "Not authenticated" }, null, undefined, "x", { ok: true }, body(null), body({ pro_percent: "50", pro_months: 1, pass_percent: null })]) {
      expect(parseSalePercents(bad), JSON.stringify(bad)).toBeNull();
      checked++;
    }
    expect(checked).toBe(7);
  });
});

describe("CompetitionPassProvider with an orgSlug", () => {
  it("first paint is what the layout rendered: the fetch only improves it after mount", () => {
    function Both() {
      return <span>{`pro:${useProSale()?.percent ?? null} pass:${usePassDiscountPercent()}`}</span>;
    }
    const html = renderToStaticMarkup(
      <CompetitionPassProvider passKey={null} orgSlug="riverside" proSale={{ percent: 35, months: 2 }} discountPercent={20}>
        <Both />
      </CompetitionPassProvider>,
    );
    expect(html).toContain("pro:35 pass:20");
  });
});
