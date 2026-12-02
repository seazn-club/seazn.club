// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2, option A): the Grand final control - "Reset if needed | Single match", one helper line under it. ONE component,
// two mounts (the format picker and the stage's settings); this file is the control itself. Static markup (vitest is `environment: "node"`), assertions
// anchored on `="` (React serialises an omitted prop as `"$undefined"`). The browser's half (the tap, the widths) is e2e.
//
// Expected sentences come from the en dictionary and the owner's picks, never from the component: the two segment labels are the blog's own
// (`content/blog/double-elimination-explained.md` names "Reset if needed" and "Single match"), so a rename here reds a sweep there.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import { GrandFinalChoice } from "@/components/v2/grand-final-choice";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";

const en = uiEn as Record<string, string>;
const noop = () => {};
/** renderToStaticMarkup escapes the apostrophe ("winners' bracket"). */
const html = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
const render = (props: Partial<Parameters<typeof GrandFinalChoice>[0]> = {}) => renderToStaticMarkup(<GrandFinalChoice value onChange={noop} {...props} />);
/** One segment's own `<label>`: the picked state lives there, so a per-option assertion cannot read the other option's. */
const optionOf = (h: string, which: "reset" | "single") => {
  const at = h.indexOf(`data-grand-final-option="${which}"`);
  expect(at, `${which} segment is on the page`).toBeGreaterThan(-1);
  return h.slice(h.lastIndexOf("<label", at), h.indexOf("</label>", at) + "</label>".length);
};

describe("the Grand final control: the owner's copy, verbatim", () => {
  it("the section label and the two segment labels are the picked ones", () => {
    const h = render();
    expect(h).toContain(">Grand final</legend>");
    expect(optionOf(h, "reset")).toContain(">Reset if needed<");
    expect(optionOf(h, "single")).toContain(">Single match<");
    expect(en["grandFinal.reset"]).toBe("Reset if needed");
    expect(en["grandFinal.single"]).toBe("Single match");
  });

  it("each choice shows its OWN helper line and not the other's (a pair: a control that always shows one passes half of this)", () => {
    const RESET = "The winners' bracket champion has not lost yet. If they lose the grand final, the two play once more to decide it.";
    const SINGLE = "One match decides the title, whoever wins it.";
    const reset = render({ value: true });
    expect(reset).toContain(html(RESET));
    expect(reset).not.toContain(SINGLE);
    const single = render({ value: false });
    expect(single).toContain(SINGLE);
    expect(single).not.toContain(html(RESET));
  });
});

describe("the Grand final control: which segment is picked", () => {
  it("true picks Reset if needed and false picks Single match: the picked segment and ONLY it is checked, selected and purple", () => {
    let checked = 0;
    for (const [value, picked, other] of [[true, "reset", "single"], [false, "single", "reset"]] as const) {
      const h = render({ value });
      expect(h, `value ${value}`).toMatch(new RegExp(`data-grand-final="${picked}"`));
      expect(optionOf(h, picked), `${picked} is picked`).toContain('data-selected="true"');
      expect(optionOf(h, picked)).toContain('checked=""');
      expect(optionOf(h, picked)).toContain("border-purple-500");
      expect(optionOf(h, other), `${other} is not`).not.toContain("data-selected");
      expect(optionOf(h, other)).not.toContain('checked=""');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("one DOM: two radios in one group, one fieldset, no phone twin", () => {
    const h = render();
    expect(h.split('type="radio"').length - 1, "radios").toBe(2);
    expect(h.split("<fieldset").length - 1, "fieldsets").toBe(1);
    expect(h).not.toMatch(/(^|[\s"])md:hidden/);
    expect(h).not.toContain("max-md:hidden");
    expect(h, "two equal segments side by side down to 320").toContain("grid-cols-2");
    expect(h, "44px tap targets").toContain("min-h-11");
  });
});

describe("the Grand final control: read-only", () => {
  it("the empty case first: an editable control is not disabled, carries no read-only mark and no amber note", () => {
    const h = render();
    expect(h).not.toMatch(/<fieldset[^>]*disabled=""/);
    expect(h).not.toContain("data-read-only");
    expect(h).not.toContain("aria-disabled");
    expect(h).not.toContain("text-amber-800");
  });

  it("read-only: the fieldset is disabled, both segments are inert and stay on screen, and the reason replaces the helper line", () => {
    for (const value of [true, false]) {
      const h = render({ value, readOnlyReason: "LOCKED-REASON" });
      expect(h, `value ${value}`).toMatch(/<fieldset[^>]*disabled=""/);
      expect(h).toContain("data-read-only");
      expect(h).toContain("LOCKED-REASON");
      expect(h, "the helper line is replaced, not stacked").not.toContain(en["grandFinal.singleHint"]!);
      expect(h).not.toContain(html(en["grandFinal.resetHint"]!));
      expect(h.split('aria-disabled="true"').length - 1, "both segments are inert").toBe(2);
      expect(h.split('disabled=""').length - 1, "the fieldset and both radios").toBe(3);
      expect(h, "the reason is the amber note, as Third place's is").toContain("text-amber-800");
      // never hidden: the organiser can see what was chosen
      expect(optionOf(h, value ? "reset" : "single")).toContain('data-selected="true"');
    }
  });

  it("busy (a PATCH in flight) disables the control without saying a lock", () => {
    const h = render({ busy: true });
    expect(h).toMatch(/<fieldset[^>]*disabled=""/);
    expect(h).not.toContain("data-read-only");
  });
});

describe("the Grand final control: four locales", () => {
  const LOCALES: [Locale, Dict][] = [
    ["en", uiEn as Dict],
    ["es", uiEs as Dict],
    ["fr", uiFr as Dict],
    ["nl", uiNl as Dict],
  ];
  it("every locale renders its own label, segments and both helper lines (4 locales; each non-English line differs from English)", () => {
    let checked = 0;
    for (const [locale, dict] of LOCALES) {
      for (const [value, hint] of [[true, "grandFinal.resetHint"], [false, "grandFinal.singleHint"]] as const) {
        const h = renderToStaticMarkup(
          <DictProvider dict={dict} locale={locale}>
            <GrandFinalChoice value={value} onChange={noop} />
          </DictProvider>,
        );
        const own = dict as Record<string, string>;
        expect(h, `${locale} label`).toContain(html(own["grandFinal.label"]!));
        expect(h, `${locale} reset`).toContain(html(own["grandFinal.reset"]!));
        expect(h, `${locale} single`).toContain(html(own["grandFinal.single"]!));
        expect(h, `${locale} ${hint}`).toContain(html(own[hint]!));
        if (locale !== "en") {
          expect(own[hint], `${locale} ${hint} is translated`).not.toBe(en[hint]);
          expect(own["grandFinal.reset"], `${locale} reset label is translated`).not.toBe(en["grandFinal.reset"]);
        }
        checked++;
      }
    }
    expect(checked, "locale x choice renders checked").toBe(8);
  });
});
