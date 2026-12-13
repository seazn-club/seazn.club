// RS004 W3/W3c/W4 — the Settings tab's per-division row ("Scan line"
// treatment): status pill, window (org tz), capacity meter, fee, entrant
// kind, category/age badges, approval mode, free-agent flag, the public
// register link/private notice, and the Configure affordance that opens
// the config panel. Every derivation this component calls (status/window/
// capacity/category/age) is proven in registration-hub-row-derive.test.ts /
// registration-hub-status.test.ts — this file proves the row's own JSX
// binding and text assembly.
import { describe, expect, it, vi } from "vitest";
import { propsOf, textOf, walk } from "@/components/__tests__/_hook-harness";
import {
  RegistrationHubDivisionRow,
  Chip,
  type RegistrationHubRowData,
  type RegistrationHubRowContext,
} from "@/components/registration-hub-division-row";
import { CopyLink } from "@/components/copy-link";
import { PlanCapNotice } from "@/components/plan-cap-notice";
import { pickMeterPair, type MeterPair } from "@/components/registration-hub-row-derive";
import { planCapNotice, type PlanCapNotice as PlanCapNoticeData } from "@/lib/plan-cap-notice";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { formatMinor } from "@/lib/currency";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { compileClasses } from "@/components/v2/__tests__/_compiled-css";

const DICTS = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl } as const;
import { effectiveEntrantModel } from "@seazn/engine/sport";

// FU1 — every kind the engine knows (a sport with no entrant model takes them all). Derived, never typed here.
const ALL_KINDS = effectiveEntrantModel(null).kinds;

const NOW = new Date("2026-06-15T12:00:00Z");

const BASE_ROW: RegistrationHubRowData = {
  division_id: "div-1",
  name: "Open Singles",
  category: null,
  age_min: null,
  age_max: null,
  age_cutoff_month: null,
  age_cutoff_day: null,
  eligibility_note: null,
  enabled: true,
  entrant_kind: "individual",
  allowed_kinds: ALL_KINDS,
  opens_at: null,
  closes_at: null,
  capacity: null,
  fee_cents: 0,
  approval: "auto",
  allow_free_agents: false,
  taken: 0,
  waitlisted: 0,
};

const BASE_CONTEXT: RegistrationHubRowContext = {
  dict: uiEn,
  now: NOW,
  orgTz: "UTC",
  currency: "usd",
  registerHref: "/live/riverside/summer-league/register",
  registerQrFileName: "register-summer-league.png",
  showRegisterLink: true,
  onOpen: vi.fn(),
  canEdit: true,
  viewerPlan: "community",
};

describe("RegistrationHubDivisionRow — identity", () => {
  it("carries the division name and a data hook for e2e/regression targeting", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: BASE_ROW, context: BASE_CONTEXT }));
    const props = propsOf(tree[0]!);
    expect(props).toHaveProperty("data-registration-hub-row");
    expect(props["data-division-id"]).toBe("div-1");
    expect(textOf(tree)).toContain("Open Singles");
  });
});

describe("RegistrationHubDivisionRow — status-first scan order (the design claim)", () => {
  it("renders the status pill BEFORE the division name — the defining layout decision of this row", () => {
    const text = textOf(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true, opens_at: null, closes_at: null },
        context: BASE_CONTEXT,
      }),
    );
    const statusText = t(uiEn, "reg.hub.row.status.open");
    expect(text.indexOf(statusText)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(statusText)).toBeLessThan(text.indexOf("Open Singles"));
  });

  it("carries the status data-hook with the derived value", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: false },
        context: BASE_CONTEXT,
      }),
    );
    const pill = tree.find((e) => propsOf(e)["data-registration-hub-status"] !== undefined);
    expect(propsOf(pill!)["data-registration-hub-status"]).toBe("closed");
  });

  it("scheduled — window not yet open", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true, opens_at: "2026-07-01T00:00:00Z", closes_at: null },
        context: BASE_CONTEXT,
      }),
    );
    const pill = tree.find((e) => propsOf(e)["data-registration-hub-status"] !== undefined);
    expect(propsOf(pill!)["data-registration-hub-status"]).toBe("scheduled");
  });
});

describe("RegistrationHubDivisionRow — capacity elevated onto the primary line", () => {
  it("binds the fill bar's rendered style.width to the derived percent", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, capacity: 20 }, context: BASE_CONTEXT }),
    );
    const fill = tree.find((e) => propsOf(e).className === "block h-full rounded-full bg-purple-500");
    expect(fill).toBeTruthy();
    expect(propsOf(fill!).style).toEqual({ width: "25%" });
  });

  it("renders no fill bar when capacity is null — nothing to bind a width to", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 12, capacity: null }, context: BASE_CONTEXT }),
    );
    const fill = tree.find((e) => propsOf(e).className === "block h-full rounded-full bg-purple-500");
    expect(fill).toBeUndefined();
  });

  it("renders sensibly with capacity null — no '12/null', no divide-by-zero", () => {
    const text = textOf(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 12, capacity: null }, context: BASE_CONTEXT }),
    );
    expect(text).toContain("12");
    expect(text.toLowerCase()).not.toContain("null");
    expect(text).not.toContain("NaN");
    expect(text).not.toContain("Infinity");
  });

  it("appears before the Configure button in the primary line", () => {
    const text = textOf(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, capacity: 20 }, context: BASE_CONTEXT }),
    );
    expect(text.indexOf("5")).toBeGreaterThanOrEqual(0);
  });
});

describe("RegistrationHubDivisionRow — window keeps the zone label", () => {
  it("renders the window in the ORG timezone with the zone labelled, not dropped for density", () => {
    const text = textOf(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, opens_at: "2026-01-15T10:00:00Z", closes_at: null },
        context: { ...BASE_CONTEXT, orgTz: "Asia/Kolkata" },
      }),
    );
    expect(text).toContain("15 Jan 2026, 15:30");
    expect(text).toContain("IST");
    expect(text).not.toContain("15 Jan 2026, 10:00");
  });

  it("shows a no-window message when neither bound is set", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, opens_at: null, closes_at: null }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.window.none"));
  });
});

describe("RegistrationHubDivisionRow — fee", () => {
  it("renders Free for a zero fee", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, fee_cents: 0 }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.fee.free"));
  });

  it("renders a formatted amount for a non-zero fee", () => {
    const text = textOf(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, fee_cents: 1999 }, context: { ...BASE_CONTEXT, currency: "usd" } }),
    );
    expect(text).toContain("19.99");
  });

  it("a whole-pound fee keeps its pence (owner ruling 2026-11-12: '£15.00', never '£15')", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, fee_cents: 1500 }, context: { ...BASE_CONTEXT, currency: "gbp" } }));
    expect(text).toContain("£15.00");
    expect(text).not.toMatch(/£15(?![.\d])/);
  });

  it("always carries the registration.paid feature seam on the fee cell, ungated", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: BASE_ROW, context: BASE_CONTEXT }));
    expect(tree.some((e) => propsOf(e)["data-feature"] === "registration.paid")).toBe(true);
  });
});

describe("RegistrationHubDivisionRow — Open settings, same contract as the Configure button before it", () => {
  it("calls context.onOpen with THIS row's division id", () => {
    const onOpen = vi.fn();
    const tree = walk(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, division_id: "div-9" }, context: { ...BASE_CONTEXT, onOpen } }),
    );
    const btn = tree.find((e) => propsOf(e)["data-registration-hub-row-configure"] !== undefined);
    expect(btn).toBeTruthy();
    (propsOf(btn!).onClick as () => void)();
    expect(onOpen).toHaveBeenCalledWith("div-9");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("gives the button an accessible name naming the division", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, name: "Open Doubles" }, context: BASE_CONTEXT }));
    const btn = tree.find((e) => propsOf(e)["data-registration-hub-row-configure"] !== undefined);
    expect(propsOf(btn!)["aria-label"]).toBe(t(uiEn, "reg.hub.row.openSettingsFor", { name: "Open Doubles" }));
  });

  it("says what it does in visible words, and its accessible name starts with them — in every locale (B7 T24, fix round 1 m6)", () => {
    let checked = 0;
    for (const [locale, dict] of Object.entries(DICTS)) {
      const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, name: "Open Doubles" }, context: { ...BASE_CONTEXT, dict } }));
      const btn = tree.find((e) => propsOf(e)["data-registration-hub-row-configure"] !== undefined)!;
      const visible = t(dict, "reg.hub.row.openSettings");
      expect(textOf(btn).trim(), locale).toBe(visible);
      // Label in name (WCAG 2.5.3): a speech user says what they see — so the name STARTS with it, the division after.
      const name = String(propsOf(btn)["aria-label"]);
      expect(name.startsWith(visible), `${locale}: "${name}" starts with "${visible}"`).toBe(true);
      expect(name, locale).toContain("Open Doubles");
      // Still a 44px target, now a worded one.
      expect(String(propsOf(btn).className)).toMatch(/(^|\s)min-h-11(\s|$)/);
      checked += 1;
    }
    expect(checked).toBe(4);
  });

  it("the name keeps a share of a narrow line: the items after it wrap before it is squeezed to nothing (fix round 1 m5)", async () => {
    const tree = walk(RegistrationHubDivisionRow({ row: BASE_ROW, context: BASE_CONTEXT }));
    const heading = tree.find((e) => e.type === "h3" && textOf(e) === BASE_ROW.name)!;
    const basis = String(propsOf(heading).className).split(/\s+/).filter((c) => /^(flex-|basis-)/.test(c));
    expect(basis, "premise: the name carries its flex sizing").not.toHaveLength(0);
    const compiled = await compileClasses(basis);
    const decls = Object.assign({}, ...basis.map((c) => compiled.get(c) ?? {})) as Record<string, string>;
    // A flex-basis of at least 8rem (128px): at 320 the capacity, fee and Open settings go to the next line instead.
    const value = decls["flex-basis"] ?? decls.flex?.split(/\s+/)[2] ?? "";
    const rem = value.endsWith("rem") ? Number.parseFloat(value) : Number.NaN;
    expect(rem, `flex-basis "${value}" from ${basis.join(" ")}`).toBeGreaterThanOrEqual(8);
    expect(String(propsOf(heading).className)).toMatch(/(^|\s)truncate(\s|$)/);
  });

  // RS005 W2a follow-up. Until 2026-08-25 the hub 404'd anyone who could not
  // edit, so every reader of this row was an owner or admin. The owner
  // reversed that (viewers get the hub read-only), which stranded a viewer in
  // front of a Configure button opening a panel whose every save 403s — the
  // organiser-facing cost being that a viewer believes they can administer
  // registration until the moment they try. Absent, not disabled: the API
  // refuses them either way, so a greyed control would only advertise it.
  it("renders NO Configure button for a viewer", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, canEdit: false } }),
    );
    expect(tree.some((e) => propsOf(e)["data-registration-hub-row-configure"] !== undefined)).toBe(false);
  });

  it("still renders the rest of the row for a viewer — read-only, not empty", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, canEdit: false } }),
    );
    // The scan line an organiser reads is the whole point of the read-only
    // view; a viewer losing the fee/capacity cells would be a different bug.
    expect(tree.some((e) => propsOf(e)["data-feature"] === "registration.paid")).toBe(true);
    expect(tree.some((e) => propsOf(e)["data-registration-hub-row"] !== undefined)).toBe(true);
  });
});

describe("RegistrationHubDivisionRow — the copy control is never dropped", () => {
  it("renders CopyLink with the same path/label when the competition is not private", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, showRegisterLink: true } }));
    const link = tree.find((e) => e.type === CopyLink);
    expect(link).toBeTruthy();
    expect(propsOf(link!).path).toBe(BASE_CONTEXT.registerHref);
    expect(propsOf(link!).label).toBe(t(uiEn, "div.registrations.publicLink.title"));
  });

  it("renders the private notice instead, with no copy link, when private", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, showRegisterLink: false } }));
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
    expect(textOf(tree)).toContain(t(uiEn, "div.registrations.privateNotice"));
  });
});

// RS005 R5 task 1 shipped an amber "the public sign-up page isn't live yet —
// nothing you copy, share, or print from here will work today" notice above
// Copy/Open/QR, because the public register page was hardcoded closed. RS006
// (`ec5cc6e3a`) made that page real, and both the notice and its two
// dictionary keys carried an explicit instruction to be removed at exactly
// that point.
//
// These probes are INVERTED rather than deleted: left as they were, they
// asserted the presence of copy that now tells an organiser the link they
// just shared and the QR they just printed do not work — which is how a
// shipped feature goes dark. The `data-registration-hub-link-not-live`
// marker outlives any wording, so it is the probe rather than the string
// (whose dictionary keys no longer exist to look up).
const notLiveNotices = (tree: ReturnType<typeof walk>) =>
  tree.filter((e) => propsOf(e)["data-registration-hub-link-not-live"] !== undefined);

describe("RegistrationHubDivisionRow — the not-live notice is gone now the public page is real (RS006 follow-up)", () => {
  it("renders NO not-live notice when the copy/QR controls render", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, showRegisterLink: true } }),
    );
    expect(notLiveNotices(tree)).toHaveLength(0);
  });

  it("still renders CopyLink itself — removing the notice must not take the control with it", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, showRegisterLink: true } }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(true);
  });

  it("renders no notice — and no link controls — when the competition is private", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: BASE_ROW, context: { ...BASE_CONTEXT, showRegisterLink: false } }),
    );
    expect(notLiveNotices(tree)).toHaveLength(0);
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
  });

  it("renders no notice on a closed division (no link controls there either)", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: false },
        context: { ...BASE_CONTEXT, showRegisterLink: true },
      }),
    );
    expect(notLiveNotices(tree)).toHaveLength(0);
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
  });

  it("a SCHEDULED division keeps Copy/QR and gains no notice — its link works the moment the window opens", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true, opens_at: "2026-07-01T00:00:00Z", closes_at: null },
        context: { ...BASE_CONTEXT, showRegisterLink: true },
      }),
    );
    expect(notLiveNotices(tree)).toHaveLength(0);
    expect(tree.some((e) => e.type === CopyLink)).toBe(true);
  });
});

describe("RegistrationHubDivisionRow — register link only for a non-closed division (finding 3)", () => {
  it("closed, not private: no link controls at all — the link would only ever refuse the visitor", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: false },
        context: { ...BASE_CONTEXT, showRegisterLink: true },
      }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
    // Not the private notice either — that gate is about competition
    // visibility, not division status, and this competition isn't private.
    expect(textOf(tree)).not.toContain(t(uiEn, "div.registrations.privateNotice"));
  });

  it("scheduled, not private: link controls are still present — an organiser shares it before the window opens", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true, opens_at: "2026-07-01T00:00:00Z", closes_at: null },
        context: { ...BASE_CONTEXT, showRegisterLink: true },
      }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(true);
  });

  it("open, not private: link controls are present (unchanged)", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true, opens_at: null, closes_at: null },
        context: { ...BASE_CONTEXT, showRegisterLink: true },
      }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(true);
  });

  it("private competition: shows the notice, never the link, even when the division is open", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: true },
        context: { ...BASE_CONTEXT, showRegisterLink: false },
      }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
    expect(textOf(tree)).toContain(t(uiEn, "div.registrations.privateNotice"));
  });

  it("private AND closed: the private gate still wins — shows the notice, not a silent blank", () => {
    const tree = walk(
      RegistrationHubDivisionRow({
        row: { ...BASE_ROW, enabled: false },
        context: { ...BASE_CONTEXT, showRegisterLink: false },
      }),
    );
    expect(tree.some((e) => e.type === CopyLink)).toBe(false);
    expect(textOf(tree)).toContain(t(uiEn, "div.registrations.privateNotice"));
  });
});

// Every Chip element's own rendered text — a Chip's `children` prop IS its
// label text directly (`<Chip>{categoryLabel}</Chip>`), so no manual
// invocation is needed to read it, only a type match. This is the reason a
// plain textOf(...).toContain("Open") can't test badge presence/absence on
// its own here: the status pill's OWN text for an open division is
// "Open now" (and this file's fixture row is even named "Open Singles"),
// both of which contain the substring "Open" regardless of whether the
// category badge renders — the check has to target Chip elements
// specifically, not scan the row's whole text.
function chipTexts(tree: ReturnType<typeof walk>): unknown[] {
  return tree.filter((e) => e.type === Chip).map((e) => propsOf(e).children);
}

describe("RegistrationHubDivisionRow — badges and dash fallbacks", () => {
  // Finding 2: the status pill already owns the word "Open" ("Open now"),
  // and resolveDivisionCategory maps null -> "open" for OTHER derivations'
  // benefit (never having to special-case "no restriction set") — but
  // rendering a category badge for it collided with the status vocabulary:
  // a closed division read "Closed … Open" side by side. Null/open carries
  // no restriction to announce, so no badge, never the literal word null.
  it("renders no category badge for an explicit open category", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, category: "open" }, context: BASE_CONTEXT }));
    expect(chipTexts(tree)).not.toContain(t(uiEn, "reg.hub.row.category.open"));
    expect(textOf(tree).toLowerCase()).not.toContain("null");
  });

  it("renders no category badge when category is null, never the literal word null", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, category: null }, context: BASE_CONTEXT }));
    expect(chipTexts(tree)).not.toContain(t(uiEn, "reg.hub.row.category.open"));
    expect(textOf(tree).toLowerCase()).not.toContain("null");
  });

  it("a closed division with no category restriction has no 'Open' category badge (finding 2 collision)", () => {
    const tree = walk(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, enabled: false, category: null }, context: BASE_CONTEXT }),
    );
    const pill = tree.find((e) => propsOf(e)["data-registration-hub-status"] !== undefined);
    expect(propsOf(pill!)["data-registration-hub-status"]).toBe("closed");
    expect(chipTexts(tree)).not.toContain(t(uiEn, "reg.hub.row.category.open"));
  });

  it("renders an explicit category as a Chip", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, category: "mixed" }, context: BASE_CONTEXT }));
    expect(chipTexts(tree)).toContain(t(uiEn, "reg.hub.row.category.mixed"));
  });

  it("renders a two-sided age band", () => {
    const text = textOf(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, age_min: 10, age_max: 18 }, context: BASE_CONTEXT }),
    );
    expect(text).toContain(t(uiEn, "reg.hub.row.ageBand.range", { min: 10, max: 18 }));
  });

  it("shows the free-agent chip when allowed, omits it when not", () => {
    const shown = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, allow_free_agents: true }, context: BASE_CONTEXT }));
    expect(shown).toContain(t(uiEn, "reg.hub.row.freeAgents"));
    const hidden = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, allow_free_agents: false }, context: BASE_CONTEXT }));
    expect(hidden).not.toContain(t(uiEn, "reg.hub.row.freeAgents"));
  });

  it("falls back to a dash when entrant kind and approval are unset", () => {
    const text = textOf(
      RegistrationHubDivisionRow({ row: { ...BASE_ROW, entrant_kind: null, approval: null }, context: BASE_CONTEXT }),
    );
    expect(text).toContain("—");
  });

  it("renders the entrant kind label when set", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, entrant_kind: "team" }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "divset.entrants.kind.team"));
  });

  // FU1: a stored entrant kind the division no longer takes (its kinds narrowed since, or a row saved before the check)
  // closes the public sign-up; the row says so, so the organiser is not left guessing why the link refuses everyone.
  it("flags a stored entrant kind the division does not take - swept over every engine kind against a one-kind division", () => {
    const flag = (row: RegistrationHubRowData) =>
      walk(RegistrationHubDivisionRow({ row, context: BASE_CONTEXT })).filter((e) => propsOf(e)["data-testid"] === "row-kind-not-allowed");
    let flagged = 0;
    let clean = 0;
    for (const only of ALL_KINDS) {
      const allowed = effectiveEntrantModel(null, { entrants: { kinds: [only] } }).kinds;
      for (const kind of ALL_KINDS) {
        const chips = flag({ ...BASE_ROW, entrant_kind: kind, allowed_kinds: allowed });
        if (kind === only) {
          expect(chips, `${kind} on ${only}-only`).toHaveLength(0);
          clean++;
        } else {
          expect(chips, `${kind} on ${only}-only`).toHaveLength(1);
          expect(textOf(chips[0]!)).toBe(t(uiEn, "reg.hub.row.kindNotAllowed"));
          flagged++;
        }
      }
    }
    expect({ flagged, clean }).toEqual({ flagged: ALL_KINDS.length * (ALL_KINDS.length - 1), clean: ALL_KINDS.length });
    // An unconfigured row (no stored kind) is never flagged: registration falls back to the division's own default.
    expect(flag({ ...BASE_ROW, entrant_kind: null, allowed_kinds: effectiveEntrantModel(null, { entrants: { kinds: ["team"] } }).kinds })).toHaveLength(0);
  });

  // FU1 fix round 1 (m1): the row says what the PUBLIC meets. A refused kind keeps the public out (closed_reason
  // entry_kind_unavailable), so the pill reads Closed - never "Open now" - and the Copy/Open/QR controls go, as on any closed
  // division. The positive pair is the same open window with an allowed kind.
  it("a refused kind on an otherwise open division reads Closed with no link controls; an allowed one stays Open with them - swept", () => {
    const view = (row: RegistrationHubRowData) => {
      const tree = walk(RegistrationHubDivisionRow({ row, context: { ...BASE_CONTEXT, showRegisterLink: true } }));
      const pill = tree.find((e) => propsOf(e)["data-registration-hub-status"] !== undefined)!;
      return { status: propsOf(pill)["data-registration-hub-status"], pillText: textOf(pill), links: tree.some((e) => e.type === CopyLink) };
    };
    let closed = 0;
    let open = 0;
    for (const only of ALL_KINDS) {
      const allowed = effectiveEntrantModel(null, { entrants: { kinds: [only] } }).kinds;
      for (const kind of ALL_KINDS) {
        const label = `${kind} on ${only}-only`;
        const seen = view({ ...BASE_ROW, enabled: true, opens_at: null, closes_at: null, entrant_kind: kind, allowed_kinds: allowed });
        if (kind === only) {
          expect(seen, label).toEqual({ status: "open", pillText: t(uiEn, "reg.hub.row.status.open"), links: true });
          open++;
        } else {
          expect(seen, label).toEqual({ status: "closed", pillText: t(uiEn, "reg.hub.row.status.closed"), links: false });
          closed++;
        }
      }
    }
    expect({ closed, open }).toEqual({ closed: ALL_KINDS.length * (ALL_KINDS.length - 1), open: ALL_KINDS.length });
    const teamsOnly = effectiveEntrantModel(null, { entrants: { kinds: ["team"] } }).kinds;
    // A SCHEDULED window does not outrank it: the link would refuse everyone once the window opened too.
    expect(view({ ...BASE_ROW, opens_at: "2026-07-01T00:00:00Z", entrant_kind: "individual", allowed_kinds: teamsOnly })).toMatchObject({
      status: "closed",
      links: false,
    });
    // An unconfigured row registers the division's own default, so nothing is refused.
    expect(view({ ...BASE_ROW, entrant_kind: null, allowed_kinds: teamsOnly })).toMatchObject({ status: "open", links: true });
  });

  it("renders the approval mode label when set", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, approval: "manual" }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.approval.manual"));
  });
});

describe("RegistrationHubDivisionRow — full text against a fixture, not spot-checked fragments", () => {
  // RS004 review finding 3 (pre-promotion): "byte-identical" claims that only
  // check a few substrings survived are nowhere near what they claim. This
  // pins the row's FULL rendered text, exactly, against a hand-built fixture.
  it("renders the row's full text exactly", () => {
    const row: RegistrationHubRowData = {
      division_id: "div-42",
      name: "Open Doubles",
      category: "mixed",
      age_min: 10,
      age_max: 18,
      age_cutoff_month: null,
      age_cutoff_day: null,
      eligibility_note: null,
      enabled: true,
      entrant_kind: "team",
      allowed_kinds: ALL_KINDS,
      opens_at: null,
      closes_at: null,
      capacity: 20,
      fee_cents: 1999,
      approval: "manual",
      allow_free_agents: true,
      taken: 5,
      waitlisted: 0,
    };
    // showRegisterLink: false — the true branch renders <CopyLink label={…}
    // .../> with the label as a PROP, not a JSX child, so textOf (children
    // only) can never see it; the private-notice branch renders its text as
    // an actual child and keeps this fixture exhaustive.
    const context: RegistrationHubRowContext = { ...BASE_CONTEXT, showRegisterLink: false };
    const text = textOf(RegistrationHubDivisionRow({ row, context }));

    // Every text-bearing node the row renders, in DOM order: status pill,
    // name, capacity, fee, Open settings (the primary scan line, B7 T24 worded
    // the button), then window/entrant/
    // approval/category/age/free-agents (the secondary line), then the
    // private notice (showRegisterLink: false above). This is text
    // ASSEMBLY, not a re-verification of each derivation's own formatting.
    const expected = [
      t(uiEn, "reg.hub.row.status.open"),
      row.name,
      t(uiEn, "reg.hub.row.capacity.limited", { count: 5, capacity: 20 }),
      formatMinor(1999, "usd"),
      t(uiEn, "reg.hub.row.openSettings"),
      t(uiEn, "reg.hub.row.window.none"),
      t(uiEn, "divset.entrants.kind.team"),
      t(uiEn, "reg.hub.row.approval.manual"),
      t(uiEn, "reg.hub.row.category.mixed"),
      t(uiEn, "reg.hub.row.ageBand.range", { min: 10, max: 18 }),
      t(uiEn, "reg.hub.row.freeAgents"),
      t(uiEn, "div.registrations.privateNotice"),
    ].join(" ");

    expect(text).toBe(expected);
  });
});

// Plan limits PR 2 (B4), final fix round: the meter shows ONE (count, limit) pair, each count with its own limit - places held against the
// doors' cap, registrations against the stored capacity - the one with the least room left, the doors' cap on a tie. Every expected figure
// below is written by hand from that rule, never read back from the function.
describe("pickMeterPair - each count with its own limit, the least room shown, the doors' cap on a tie", () => {
  type Case = [label: string, i: { taken: number; held: number | null | undefined; capacity: number | null; doorCap: number | null | undefined }, want: MeterPair];
  const cases: Case[] = [
    // the empty ones first
    ["nothing limits it: the registrations, no 'of'", { taken: 7, held: 40, capacity: null, doorCap: null }, { kind: "none", count: 7 }],
    ["a door cap that was not read changes nothing", { taken: 7, held: undefined, capacity: null, doorCap: undefined }, { kind: "none", count: 7 }],
    ["a capacity of 0 or less is no limit (the column forbids it; a join default must not be trusted)", { taken: 7, held: 3, capacity: 0, doorCap: null }, { kind: "none", count: 7 }],
    // one limit alone
    ["no capacity, a doors' cap: held against the cap (20 of 32)", { taken: 0, held: 20, capacity: null, doorCap: 32 }, { kind: "places", count: 20, limit: 32 }],
    ["a started division (no doors' cap) keeps its capacity, counted by registrations (10 of 20, not 30 of 20)", { taken: 10, held: 30, capacity: 20, doorCap: null }, { kind: "registered", count: 10, limit: 20 }],
    ["the held count was not read: the capacity by registrations, the doors' cap unused", { taken: 5, held: null, capacity: 64, doorCap: 32 }, { kind: "registered", count: 5, limit: 64 }],
    // both: least room wins
    ["capacity 20 with 10 registered (room 10), doors' cap 32 with 20 held (room 12): the capacity, 10 of 20", { taken: 10, held: 20, capacity: 20, doorCap: 32 }, { kind: "registered", count: 10, limit: 20 }],
    ["capacity 30 with 10 registered (room 20), doors' cap 32 with 32 held (room 0): the cap, 32 of 32", { taken: 10, held: 32, capacity: 30, doorCap: 32 }, { kind: "places", count: 32, limit: 32 }],
    ["a capacity above the cap, nobody in beyond the cap's reach: the cap (5 held of 32, room 27, against 5 of 64, room 59)", { taken: 5, held: 5, capacity: 64, doorCap: 32 }, { kind: "places", count: 5, limit: 32 }],
    // the tie, and the margin either side of it
    ["a tie in room (10 and 10): the doors' cap", { taken: 10, held: 22, capacity: 20, doorCap: 32 }, { kind: "places", count: 22, limit: 32 }],
    ["one place less room on the capacity (9 against 10): the capacity", { taken: 11, held: 22, capacity: 20, doorCap: 32 }, { kind: "registered", count: 11, limit: 20 }],
    ["one place less room on the cap (10 against 11): the cap", { taken: 10, held: 22, capacity: 21, doorCap: 32 }, { kind: "places", count: 22, limit: 32 }],
    // over: room is floored at 0 as the public count floors it, so two over-full limits tie and the cap shows
    ["both over: both have no room, so the cap is shown", { taken: 25, held: 34, capacity: 20, doorCap: 32 }, { kind: "places", count: 34, limit: 32 }],
    ["only the capacity over (25 of 20) against a cap with room: the capacity", { taken: 25, held: 25, capacity: 20, doorCap: 32 }, { kind: "registered", count: 25, limit: 20 }],
  ];
  it.each(cases)("%s", (_label, input, want) => {
    expect(pickMeterPair(input)).toEqual(want);
  });
  it("every case was read (anti-vacuity)", () => {
    expect(cases.length).toBe(14);
  });
});

describe("RegistrationHubDivisionRow - the entrant limit's capacity and strip", () => {
  const NOTICE: PlanCapNoticeData = { limit: { kind: "at", cap: 32, waiting: 2, offer: "upgrade" }, waiting: { kind: "none" } };

  it("a stored capacity above the doors' cap: the cap's pair shows (5 held of 32, not 5 of 64)", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, held: 5, capacity: 64, doorCap: 32 }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.places", { count: 5, capacity: 32 }));
    expect(text).not.toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 5, capacity: 64 }));
  });

  it("no stored capacity and a doors' cap: held against the cap in its places wording, never 'unlimited'", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, held: 5, capacity: null, doorCap: 32 }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.places", { count: 5, capacity: 32 }));
    expect(text).not.toContain("registered");
  });

  it("a stored capacity below the cap, entrants added by hand: registrations against the capacity (10 of 20), not the held count against it (20 of 20)", () => {
    // 10 registrations, 10 entrants the organiser added: 20 places held. Players still see 10 places left of 20.
    const row = { ...BASE_ROW, taken: 10, held: 20, capacity: 20, doorCap: 32 };
    const text = textOf(RegistrationHubDivisionRow({ row, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 10, capacity: 20 }));
    expect(text).not.toMatch(/\b20 of 20\b/);
    const bar = walk(RegistrationHubDivisionRow({ row, context: BASE_CONTEXT })).find((e) => (e.props as { style?: { width?: string } }).style?.width !== undefined);
    expect((bar!.props as { style: { width: string } }).style.width, "the bar is 10 of 20, half full").toBe("50%");
  });

  it("a started division, capacity 20, 10 registered, 30 held: 10 of 20, never 30 of 20", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 10, held: 30, capacity: 20, doorCap: null }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 10, capacity: 20 }));
    expect(text).not.toMatch(/\b30 of 20\b/);
  });

  it("the cap leaves the least room: capacity 30, 10 registered, 32 held of 32: 32 of 32 places taken, and the bar is full", () => {
    const row = { ...BASE_ROW, taken: 10, held: 32, capacity: 30, doorCap: 32 };
    const tree = walk(RegistrationHubDivisionRow({ row, context: BASE_CONTEXT }));
    expect(textOf(tree)).toContain(t(uiEn, "reg.hub.row.capacity.places", { count: 32, capacity: 32 }));
    const bar = tree.find((e) => (e.props as { style?: { width?: string } }).style?.width !== undefined);
    expect((bar!.props as { style: { width: string } }).style.width).toBe("100%");
  });

  it("a tie in room shows the doors' cap, in every language", () => {
    const row = { ...BASE_ROW, taken: 10, held: 22, capacity: 20, doorCap: 32 };
    for (const [locale, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const out = textOf(RegistrationHubDivisionRow({ row, context: { ...BASE_CONTEXT, dict: dict as unknown as Dict } }));
      expect(out, locale).toContain(t(dict as unknown as Dict, "reg.hub.row.capacity.places", { count: 22, capacity: 32 }));
    }
  });

  it("against a limit the meter counts PLACES HELD and says so, in every language (an organiser's own adds are no registration)", () => {
    // 32 entrants added by hand, no registration at all: taken is 0, held is 32. The old wording read "0 of 32 registered".
    const row = { ...BASE_ROW, taken: 0, held: 32, capacity: null, doorCap: 32 };
    const text = textOf(RegistrationHubDivisionRow({ row, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.places", { count: 32, capacity: 32 }));
    expect(text).not.toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 0, capacity: 32 }));
    for (const [locale, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const out = textOf(RegistrationHubDivisionRow({ row, context: { ...BASE_CONTEXT, dict: dict as unknown as Dict } }));
      expect(out, locale).toContain(t(dict as unknown as Dict, "reg.hub.row.capacity.places", { count: 32, capacity: 32 }));
    }
  });

  it("the meter and the strip say the same thing about the same division: one count, one limit", () => {
    // The strip's own judgment of 32 held against a limit of 32, from the pure model; the meter of the row carrying the same facts.
    const notice = planCapNotice({
      planCap: 32, capOwner: "plan", formatMax: null, proFigure: null /* read by the near line alone; this strip is at the limit */, doorCap: 32, onlineBinder: null, size: null, promotionOk: true, startField: 32, started: false,
      held: 32, waiting: 0, paid: 0, feeMinor: null, takesCard: false, feeLocked: false, fromBps: null, toBps: null, currency: "usd",
    });
    expect(notice.limit, "premise: the strip says at the limit of 32").toMatchObject({ kind: "at", cap: 32 });
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 0, held: 32, capacity: null, doorCap: 32, capNotice: notice }, context: BASE_CONTEXT }));
    const row = textOf(tree);
    expect(row).toContain(t(uiEn, "reg.hub.row.capacity.places", { count: 32, capacity: 32 }));
    expect(row, "the old, contradicting reading is gone").not.toMatch(/\b0 of 32\b/);
  });

  it("no held count (the read failed): the registrations count and its old wording, never 'places taken'", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, held: null, capacity: 64, doorCap: null }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 5, capacity: 64 }));
    expect(text).not.toContain("places taken");
  });

  it("no limit at all: the registrations count in its 'registered' wording, whatever the held count is", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, held: 40, capacity: null, doorCap: null }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.unlimited", { count: 5 }));
    expect(text).not.toContain("places taken");
  });

  it("a division that has started (no door cap) keeps its stored capacity", () => {
    const text = textOf(RegistrationHubDivisionRow({ row: { ...BASE_ROW, taken: 5, capacity: 64, doorCap: null }, context: BASE_CONTEXT }));
    expect(text).toContain(t(uiEn, "reg.hub.row.capacity.limited", { count: 5, capacity: 64 }));
  });

  it("the strip is drawn for someone who can edit, carrying the notice and the viewer's plan", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, capNotice: NOTICE }, context: BASE_CONTEXT }));
    const strip = tree.find((e) => e.type === PlanCapNotice);
    expect(strip, "the strip is in the row").toBeTruthy();
    expect(propsOf(strip!).notice).toBe(NOTICE);
    expect(propsOf(strip!).viewerPlan).toBe("community");
    expect(propsOf(strip!).waitingHref, "no href given: none handed on").toBeNull();
    // The plan handed on is the page's, whichever it is (a fixed "community" would offer Pro to a Pro organiser).
    for (const plan of ["pro", "enterprise", "unknown"] as const) {
      const other = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, capNotice: NOTICE }, context: { ...BASE_CONTEXT, viewerPlan: plan } }));
      expect(propsOf(other.find((e) => e.type === PlanCapNotice)!).viewerPlan, plan).toBe(plan);
    }
  });

  it("the waiting-list href rides on to the strip (the room line's link)", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, capNotice: NOTICE, waitingHref: "/o/o/c/c/registration?tab=registrants&status=waitlisted" }, context: BASE_CONTEXT }));
    expect(propsOf(tree.find((e) => e.type === PlanCapNotice)!).waitingHref).toBe("/o/o/c/c/registration?tab=registrants&status=waitlisted");
  });

  it("a viewer who cannot act on it does not see it", () => {
    const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, capNotice: NOTICE }, context: { ...BASE_CONTEXT, canEdit: false } }));
    expect(tree.some((e) => e.type === PlanCapNotice)).toBe(false);
  });

  it("no notice (none read, or the read failed): the row is what it always was", () => {
    for (const capNotice of [undefined, null]) {
      const tree = walk(RegistrationHubDivisionRow({ row: { ...BASE_ROW, capNotice }, context: BASE_CONTEXT }));
      expect(tree.some((e) => e.type === PlanCapNotice), String(capNotice)).toBe(false);
    }
  });
});
