// WBR m3: the R62 language sweep (e2e/cricket-overlay-language.spec.ts, CI-only) used to drop every overlay key whose translation equals,
// contains or is contained in the English value - silently, so copied English passed as a cognate. The exemption is now an explicit
// allow-list (e2e/helpers/overlay-language-kit.ts): this file holds the dictionaries to it, locally and in every vitest run.
//
// The dictionaries are read from disk as they are; the classifier is also driven with SYNTHETIC dictionaries, whose answers are written
// here from the rule's own definition, never from the kit.
import { describe, expect, it } from "vitest";
import { HOW_KEY } from "../designs/cricket/moments";
import { RULED, SWEEP_LOCALES, classifyOverlayKeys, dict, sweptKeys } from "../../../../e2e/helpers/overlay-language-kit";

const EN = dict("en");
const overlayKeys = Object.keys(EN).filter((k) => k.startsWith("overlay."));

describe("the overlay dictionaries against the language sweep's allow-list", () => {
  it("every overlay word the sweep cannot judge is named in the allow-list with its reason, and every name is still needed - in each sweep locale", () => {
    expect(overlayKeys.length, "anti-vacuity: the English overlay namespace is not empty").toBeGreaterThan(0);
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      const c = classifyOverlayKeys(EN, dict(loc), RULED[loc]);
      expect(c.missing, `${loc}: overlay keys the dictionary lacks`).toEqual([]);
      expect(c.unruled, `${loc}: copied English with no ruling - translate it, or name it in e2e/helpers/overlay-language-kit.ts with its reason`).toEqual([]);
      expect(c.stale, `${loc}: allow-list names the dictionary no longer needs - remove them`).toEqual([]);
      expect(c.swept.length, `${loc}: the sweep still judges words (0 = a sweep of nothing)`).toBeGreaterThan(0);
      expect(c.ruled.length, `${loc}: the allow-list is not empty (the dictionaries do hold English words)`).toBeGreaterThan(0);
      checked += c.swept.length + c.ruled.length;
    }
    console.log(`overlay keys sorted: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("every ruling carries a one-line reason", () => {
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      for (const [key, reason] of Object.entries(RULED[loc])) {
        expect(reason.trim().length, `${loc} ${key}: a reason`).toBeGreaterThan(10);
        expect(reason, `${loc} ${key}: one line`).not.toMatch(/\n/);
        expect(key.startsWith("overlay."), `${loc} ${key}: an overlay key`).toBe(true);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
  });

  it("the sweep's compared keys are exactly the sorted-in ones (the spec reads `sweptKeys`)", () => {
    for (const loc of SWEEP_LOCALES) {
      const own = dict(loc);
      const c = classifyOverlayKeys(EN, own, RULED[loc]);
      expect(sweptKeys(loc).map((k) => k.key)).toEqual(c.swept.map((k) => k.key));
      for (const k of sweptKeys(loc)) {
        expect(k.own, `${loc} ${k.key}: judged only where the locale words it differently`).not.toBe(k.en);
        expect(k.own.includes(k.en) || k.en.includes(k.own), `${loc} ${k.key}: neither contains the other`).toBe(false);
      }
    }
  });

  // The out panel's words (WBR m3): the dismissal table the panel draws from. Each is either judged by the sweep or named in the
  // allow-list - none escapes unseen (a kind the panel gains without a key here is `cricket-strip.test.tsx`'s to refuse).
  it("every dismissal word the out panel draws is judged by the sweep or ruled, in each locale; a word shorter than four characters is a code", () => {
    let checked = 0;
    for (const loc of SWEEP_LOCALES) {
      const swept = new Set(sweptKeys(loc).map((k) => k.key));
      for (const key of Object.values(HOW_KEY)) {
        const en = EN[key]!;
        const own = dict(loc)[key]!;
        const how = en.length < 4 ? "code" : swept.has(key) ? "swept" : Object.hasOwn(RULED[loc], key) ? "ruled" : "UNACCOUNTED";
        expect(how, `${loc} ${key} ("${en}" / "${own}")`).not.toBe("UNACCOUNTED");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every dismissal word in every locale").toBe(SWEEP_LOCALES.length * Object.values(HOW_KEY).length);
  });
});

describe("classifyOverlayKeys: the rule, on dictionaries written here", () => {
  const en = {
    "overlay.a.swept": "Starting soon",
    "overlay.b.same": "Wicket",
    "overlay.c.ownLonger": "Result",
    "overlay.d.enLonger": "Minutes",
    "overlay.e.placeholder": "Over {n}",
    "overlay.f.short": "OV",
    "overlay.g.gone": "Break",
    "other.namespace": "Skipped entirely",
  };
  const own = {
    "overlay.a.swept": "Comienza pronto",
    "overlay.b.same": "Wicket",
    "overlay.c.ownLonger": "Resultado",
    "overlay.d.enLonger": "Min",
    "overlay.e.placeholder": "Over {n}",
    "overlay.f.short": "OV",
    "other.namespace": "Skipped entirely",
  };

  it("sorts each key by the rule: translated, copied, own contains English, English contains own; placeholder, short, other namespace skipped; missing reported", () => {
    const c = classifyOverlayKeys(en, own, {});
    expect(c.swept.map((k) => k.key)).toEqual(["overlay.a.swept"]);
    expect(c.unruled, "equal, own contains en, en contains own - in the dictionary's order").toEqual(["overlay.b.same", "overlay.c.ownLonger", "overlay.d.enLonger"]);
    expect(c.missing).toEqual(["overlay.g.gone"]);
    expect(c.ruled).toEqual([]);
    expect(c.stale).toEqual([]);
  });

  it("an exempt key named in the allow-list is ruled, not unruled - and a name whose translation has moved on is stale", () => {
    const ruled = { "overlay.b.same": "kept in English", "overlay.a.swept": "was copied once, translated since" };
    const c = classifyOverlayKeys(en, own, ruled);
    expect(c.ruled).toEqual(["overlay.b.same"]);
    expect(c.unruled.sort()).toEqual(["overlay.c.ownLonger", "overlay.d.enLonger"]);
    expect(c.stale, "overlay.a.swept is translated, so ruling it exempt is a stale name").toEqual(["overlay.a.swept"]);
  });

  it("a name for a key the dictionary no longer holds is stale", () => {
    expect(classifyOverlayKeys(en, own, { "overlay.zzz.removed": "gone" }).stale).toEqual(["overlay.zzz.removed"]);
  });

  it("a second call and an empty dictionary: the same answer, and nothing to sort sorts to nothing", () => {
    const first = classifyOverlayKeys(en, own, {});
    expect(classifyOverlayKeys(en, own, {})).toEqual(first);
    const none = classifyOverlayKeys({}, {}, {});
    expect(none).toEqual({ swept: [], ruled: [], unruled: [], stale: [], missing: [] });
  });
});
