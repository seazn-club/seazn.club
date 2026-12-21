// Help tokens that read config, not the plan table (plan-limits F4): `{{price:<id>}}`, `{{#onsale <id>}}…{{/onsale}}`,
// `{{#feature <key> <plan>}}…{{/feature}}` and `{{stream:length}}`.
//
// Every expectation is worked from the catalogue the page reads (stripePlans, STREAM_CREDIT_PACKS, the on-sale JSON, the relay's
// MAX_DURATION_MINUTES) or from a hand-built fixture, never from the resolver under test. The money is spelled by a tiny
// formatter in THIS file (Intl directly), so a wrong rounding or a dropped currency in the resolver cannot agree with itself.
// Sport: not applicable (plan and price table, not a sport rule).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import stripePlans from "@/config/stripe-plans.json";
import onSaleJson from "@/config/on-sale.json";
import enUi from "@/dictionaries/en/ui.json";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { CREDIT_REUSE_HOURS, FREE_RESTARTS_PER_WINDOW, MAX_DURATION_MINUTES } from "@/server/relay/config";
import { PASS_ENDING_SOON_DAYS, PASS_SAFETY_STOP_DAYS, PASS_UNDER_WAY_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import type { MatrixData } from "@/lib/pricing-matrix";
import { hasHelpSwitches, resolveHelpSwitches } from "@/server/help-switches";
import { resolveHelpTokens, stripHelpTokens } from "@/server/help-tokens";

type Registry = Record<SellableId, boolean>;
const allOn = (): Registry => Object.fromEntries(SELLABLE_IDS.map((id) => [id, true])) as Registry;
const off = (...ids: SellableId[]): Registry => ({ ...allOn(), ...Object.fromEntries(ids.map((id) => [id, false])) });

/** "$11.99", "€9", "₹499": whole amounts drop the decimals, fractional ones keep two (the spelling the marketing pages use). */
function money(minor: number, currency: "USD" | "EUR" | "GBP" | "INR"): string {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat("en", {
    style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(minor / 100);
}

const cell = (int: number | null, bool: boolean | null = null) => ({ int_value: int, bool_value: bool });
const MATRIX: MatrixData = {
  "streaming.own_channel_free": { community: cell(null, false), event_pass: cell(null, true), pro: cell(null, false) },
  "divisions.per_competition.max": { community: cell(4), pro: cell(15) },
};

describe("{{price:<id>}} renders every currency of the sellable from its own catalogue", () => {
  it("the Event Pass: stripe-plans.json's pass price in USD, EUR, GBP and INR", () => {
    const pass = stripePlans.passes.find((p) => p.key === "event_pass")!;
    const o = pass.price.currency_options as Record<string, number>;
    const want = [money(pass.price.unit_amount, "USD"), money(o.eur!, "EUR"), money(o.gbp!, "GBP"), money(o.inr!, "INR")].join(" / ");
    expect(resolveHelpSwitches("Costs {{price:event_pass}}.", undefined, { registry: allOn() })).toBe(`Costs ${want}.`);
  });

  it("a Seazn-credit pack: STREAM_CREDIT_PACKS' amounts, the pack named by the id's size", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      const want = [
        money(pack.options.usd, "USD"), money(pack.options.eur, "EUR"), money(pack.gbpPence, "GBP"), money(pack.options.inr, "INR"),
      ].join(" / ");
      expect(resolveHelpSwitches(`{{price:stream_pack_${pack.size}}}`, undefined, { registry: allOn() }), `pack ${pack.size}`).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: packs walked").toBe(STREAM_CREDIT_PACKS.length);
    expect(checked).toBeGreaterThan(1);
  });

  it("an AI credit pack: stripe-plans.json's pack, matched by its key", () => {
    let checked = 0;
    for (const pack of stripePlans.packs) {
      const o = pack.price.currency_options as Record<string, number>;
      const want = [money(pack.price.unit_amount, "USD"), money(o.eur!, "EUR"), money(o.gbp!, "GBP"), money(o.inr!, "INR")].join(" / ");
      expect(resolveHelpSwitches(`{{price:${pack.key}}}`, undefined, { registry: allOn() }), pack.key).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: AI packs walked").toBeGreaterThan(1);
  });

  it("a sellable with no price, and an id the registry does not name, both throw naming the token", () => {
    expect(() => resolveHelpSwitches("{{price:seazn_hosted}}", undefined, { registry: allOn() })).toThrow(/\{\{price:seazn_hosted\}\}.*no price/);
    expect(() => resolveHelpSwitches("{{price:no_such_thing}}", undefined, { registry: allOn() })).toThrow(/\{\{price:no_such_thing\}\}/);
  });
});

describe("{{#onsale <id>}} shows its body only while the id is on sale", () => {
  const PAGE = "Before.\n{{#onsale event_pass}}\nThe pass costs {{price:event_pass}}.\n{{/onsale}}\nAfter.";

  it("on sale: the body renders, with its price", () => {
    const out = resolveHelpSwitches(PAGE, undefined, { registry: allOn() });
    expect(out).toContain("The pass costs $");
    expect(out).not.toMatch(/\{\{/);
  });

  it("off sale: the body is gone, price included, and the lines around it are untouched", () => {
    expect(resolveHelpSwitches(PAGE, undefined, { registry: off("event_pass") })).toBe("Before.\nAfter.");
  });

  it("one id's switch does not hide another's block", () => {
    const md = "{{#onsale stream_pack_5}}\nfive\n{{/onsale}}\n{{#onsale event_pass}}\npass\n{{/onsale}}\n";
    expect(resolveHelpSwitches(md, undefined, { registry: off("event_pass") })).toBe("five\n");
    expect(resolveHelpSwitches(md, undefined, { registry: off("stream_pack_5") })).toBe("pass\n");
  });

  it("with no registry given it reads the shipped config/on-sale.json", () => {
    // The expectation is the JSON's own value, read here, so a flip of the shipped file moves both sides.
    const shown = resolveHelpSwitches("{{#onsale event_pass}}X{{/onsale}}", undefined);
    expect(shown).toBe(onSaleJson.event_pass === true ? "X" : "");
  });

  it("a table kept whole: a hidden own-line block inside a table leaves no blank line to split it", () => {
    const md = "| a | b |\n| --- | --- |\n{{#onsale event_pass}}\n| pass | {{price:event_pass}} |\n{{/onsale}}\n| c | d |\n";
    expect(resolveHelpSwitches(md, undefined, { registry: off("event_pass") })).toBe("| a | b |\n| --- | --- |\n| c | d |\n");
    expect(resolveHelpSwitches(md, undefined, { registry: allOn() }).split("\n").filter((l) => l === "")).toEqual([""]);
  });

  it("blocks nest, and an inner block never evaluates inside a hidden outer one", () => {
    const md = "{{#onsale event_pass}}A{{#onsale stream_pack_1}}B{{/onsale}}C{{/onsale}}";
    expect(resolveHelpSwitches(md, undefined, { registry: allOn() })).toBe("ABC");
    expect(resolveHelpSwitches(md, undefined, { registry: off("stream_pack_1") })).toBe("AC");
    expect(resolveHelpSwitches(md, undefined, { registry: off("event_pass") })).toBe("");
    // Hidden: the inner feature block would throw (no matrix row) if it were evaluated.
    expect(resolveHelpSwitches("{{#onsale event_pass}}{{#feature no.such plan}}x{{/feature}}{{/onsale}}", MATRIX, { registry: off("event_pass") })).toBe("");
  });
});

describe("a price is never printed for an off-sale id", () => {
  it("a bare price for an off-sale id throws, naming the token, the id and the page", () => {
    expect(() => resolveHelpSwitches("{{price:event_pass}}", undefined, { registry: off("event_pass"), where: "billing/event-pass" })).toThrow(
      /\{\{price:event_pass\}\}.*billing\/event-pass.*off sale.*\{\{#onsale event_pass\}\}/s,
    );
  });

  it("a price inside ANOTHER id's block still throws: the guard is the price's own id", () => {
    expect(() =>
      resolveHelpSwitches("{{#onsale stream_pack_1}}{{price:event_pass}}{{/onsale}}", undefined, { registry: off("event_pass") }),
    ).toThrow(/\{\{price:event_pass\}\}/);
  });

  it("the page is optional in the message (a caller with no slug still gets the token)", () => {
    expect(() => resolveHelpSwitches("{{price:event_pass}}", undefined, { registry: off("event_pass") })).toThrow(/\{\{price:event_pass\}\}/);
  });
});

describe("block syntax is strict: a near miss throws instead of printing raw text", () => {
  const run = (md: string) => () => resolveHelpSwitches(md, MATRIX, { registry: allOn(), where: "x/y" });
  it("an unknown sellable names itself", () => {
    expect(run("{{#onsale nope}}a{{/onsale}}")).toThrow(/nope.*not a sellable/s);
  });
  it("an unclosed block, a stray closer and a closer of the other kind each throw", () => {
    expect(run("{{#onsale event_pass}}a")).toThrow(/unclosed.*onsale/s);
    expect(run("a{{/onsale}}")).toThrow(/\{\{\/onsale\}\}.*no open/s);
    expect(run("{{#onsale event_pass}}a{{/feature}}")).toThrow(/\{\{\/feature\}\}.*onsale/s);
  });
  it("the wrong number of words, a typo in the keyword and a space inside the braces each throw", () => {
    for (const bad of ["{{#onsale}}", "{{#onsale event_pass stream_pack_1}}", "{{#onsal event_pass}}", "{{ #onsale event_pass}}", "{{#feature streaming.own_channel_free}}"]) {
      expect(run(`${bad}x{{/onsale}}`), bad).toThrow();
    }
  });
});

describe("a near miss in another letter case throws as well (the resolver reads lower case only, so it would print raw)", () => {
  const run = (md: string) => () => resolveHelpSwitches(md, MATRIX, { registry: allOn(), where: "x/y" });
  it("{{Price:..}}, {{PRICE}}, {{ Stream:length}} and a capitalised block each throw, naming the page", () => {
    const bad = ["{{Price:event_pass}}", "{{PRICE}}", "{{ Stream:length}}", "{{#OnSale event_pass}}a{{/onsale}}", "{{/OnSale}}"];
    for (const md of bad) expect(run(md), md).toThrow(/malformed.*x\/y/s);
    expect(bad.length, "anti-vacuity: near misses tried").toBe(5);
    // The positive pair: the lower-case forms of the same tokens resolve.
    expect(run("{{stream:length}}"), "the lower-case form still resolves").not.toThrow();
  });
});

describe("{{#feature <key> <plan>}} shows its body only while the boolean cell is true", () => {
  const BODY = (plan: string) => `{{#feature streaming.own_channel_free ${plan}}}\nfree\n{{/feature}}\n`;
  it("true shows, false hides", () => {
    expect(resolveHelpSwitches(BODY("event_pass"), MATRIX, { registry: allOn() })).toBe("free\n");
    expect(resolveHelpSwitches(BODY("pro"), MATRIX, { registry: allOn() })).toBe("");
    expect(resolveHelpSwitches(BODY("community"), MATRIX, { registry: allOn() })).toBe("");
  });
  it("an integer cell, a missing plan and a missing feature throw naming the token: no boolean is guessed", () => {
    expect(() => resolveHelpSwitches("{{#feature divisions.per_competition.max pro}}x{{/feature}}", MATRIX)).toThrow(/divisions\.per_competition\.max.*not a boolean/s);
    expect(() => resolveHelpSwitches(BODY("event_pass_l"), MATRIX)).toThrow(/streaming\.own_channel_free.*event_pass_l/s);
    expect(() => resolveHelpSwitches("{{#feature no.such.key pro}}x{{/feature}}", MATRIX)).toThrow(/no\.such\.key/);
  });
  it("with no plan table the markers are dropped and the body kept (the headings walk), never printed raw", () => {
    expect(resolveHelpSwitches(BODY("event_pass"), undefined)).toBe("free\n");
  });
  it("an onsale block and a feature block compose", () => {
    const md = "{{#onsale event_pass}}{{#feature streaming.own_channel_free event_pass}}both{{/feature}}{{/onsale}}";
    expect(resolveHelpSwitches(md, MATRIX, { registry: allOn() })).toBe("both");
    expect(resolveHelpSwitches(md, MATRIX, { registry: off("event_pass") })).toBe("");
  });
});

describe("{{stream:length}} is the match length one credit covers, from MAX_DURATION_MINUTES", () => {
  it("says it in hours when the cap is a whole number of hours", () => {
    // Worked by hand from the constant: 180 minutes is 3 hours. A cap that is not whole hours is stream-figures.test.ts's rule.
    expect(MAX_DURATION_MINUTES % 60, "the test assumes a whole-hour cap").toBe(0);
    const hours = MAX_DURATION_MINUTES / 60;
    expect(resolveHelpSwitches("up to {{stream:length}}.", undefined)).toBe(`up to ${hours} ${hours === 1 ? "hour" : "hours"}.`);
  });
  it("any other stream token throws", () => {
    expect(() => resolveHelpSwitches("{{stream:cost}}", undefined)).toThrow(/\{\{stream:cost\}\}/);
  });
});

describe("{{stream:restart_window}} and {{stream:free_restarts}} are the free-restart rule, from the relay's own constants", () => {
  it("say the window in hours and the count in times", () => {
    expect(CREDIT_REUSE_HOURS, "the test assumes a plural window").toBeGreaterThan(1);
    expect(FREE_RESTARTS_PER_WINDOW, "the test assumes a plural count").toBeGreaterThan(1);
    expect(resolveHelpSwitches("within {{stream:restart_window}}, free {{stream:free_restarts}}.", undefined)).toBe(
      `within ${CREDIT_REUSE_HOURS} hours, free ${FREE_RESTARTS_PER_WINDOW} times.`,
    );
  });
  it("the credits page states the rule with them: the window, the count, and that the video's arrival spends the credit", () => {
    const help = readFileSync(join(process.cwd(), "content", "help", "billing", "match-credits.md"), "utf8");
    expect(help, "premise: the page types no restart figure").toContain("{{stream:restart_window}}");
    expect(help).toContain("{{stream:free_restarts}}");
    const printed = resolveHelpSwitches(help, undefined, { where: "billing/match-credits" });
    expect(printed).toContain(`within ${CREDIT_REUSE_HOURS} hours of that credit is free ${FREE_RESTARTS_PER_WINDOW} times`);
    expect(printed).toContain("used when the phone's video reaches Seazn");
    expect(printed).toContain("no refund for a short start");
    // The refund rows credit history can still show, under the labels the screen itself uses.
    expect(printed).toContain(`**${enUi["settings.credits.stream.kind.refundNoCamera"]}**`);
    expect(printed).toContain(`**${enUi["settings.credits.stream.kind.refundStaff"]}**`);
  });
});

describe("{{pass:...}} are the Event Pass's lengths of time, from lib/event-pass-window.ts", () => {
  // The expected words are built from the four constants, never typed: the day the window moves, the page and this test move with it.
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  it("each name prints its own constant, in English's plural", () => {
    const cases: Array<[string, number]> = [
      ["window", PASS_WINDOW_DAYS],
      ["stop", PASS_SAFETY_STOP_DAYS],
      ["underway", PASS_UNDER_WAY_DAYS],
      ["soon", PASS_ENDING_SOON_DAYS],
    ];
    for (const [name, n] of cases) expect(resolveHelpSwitches(`for {{pass:${name}}}.`, undefined), name).toBe(`for ${days(n)}.`);
    expect(cases.length, "anti-vacuity: the four names").toBe(4);
    // The two 90s are two constants: telling them apart is what the names are for.
    expect(new Set(cases.map(([name]) => name)).size).toBe(4);
  });
  it("a token inside a hidden block is not evaluated, and one inside a visible block is", () => {
    const md = "{{#onsale event_pass}}{{pass:window}}{{/onsale}}";
    expect(resolveHelpSwitches(md, undefined, { registry: allOn() })).toBe(days(PASS_WINDOW_DAYS));
    expect(resolveHelpSwitches(md, undefined, { registry: off("event_pass") })).toBe("");
  });
  it("an unknown name, a bare {{pass}}, a space inside the braces and another letter case each throw, naming the page", () => {
    const bad = ["{{pass:month}}", "{{pass}}", "{{pass:}}", "{{ pass:window}}", "{{Pass:window}}", "{{PASS:window}}"];
    for (const md of bad) expect(() => resolveHelpSwitches(md, undefined, { where: "x/y" }), md).toThrow(/x\/y/);
    expect(bad.length, "anti-vacuity: near misses tried").toBe(6);
  });
  it("hasHelpSwitches sees it, so a page that carries only these is still resolved", () => {
    expect(hasHelpSwitches("for {{pass:window}}")).toBe(true);
    expect(hasHelpSwitches("for thirty days")).toBe(false);
  });
});

describe("the resolver runs the switch layer before the plan tokens", () => {
  it("resolveHelpTokens hides an off-sale block whose plan token has no cell, and prints the rest", () => {
    const md = "{{#onsale event_pass}}{{plan:no.such:event_pass}}{{/onsale}}Fee {{plan:divisions.per_competition.max:pro}}.";
    expect(resolveHelpTokens(md, MATRIX, { registry: off("event_pass") })).toBe("Fee 15.");
    expect(() => resolveHelpTokens(md, MATRIX, { registry: allOn() })).toThrow(/no\.such/);
  });
});

describe("stripHelpTokens (the search index, no plan table) drops every new token as well", () => {
  it("leaves no brace pair of a price, stream or block marker", () => {
    const out = stripHelpTokens("Pass {{price:event_pass}} up to {{stream:length}} for {{pass:window}} {{#onsale event_pass}}{{/onsale}}{{#feature a b}}{{/feature}} end");
    expect(out).not.toMatch(/\{\{/);
    expect(out).toContain("Pass");
    expect(out).toContain("end");
  });
});
