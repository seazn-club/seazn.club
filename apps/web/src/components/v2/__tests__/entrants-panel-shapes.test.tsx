import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import {
  NewEntrantFields,
  RosterEditor,
  EntrantsPanel,
  eligibilityBadges,
  type EntrantsPanelEligibility,
} from "@/components/v2/entrants-panel";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import { t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";

const testMsg = (key: string, vars?: Record<string, string | number>) => t(uiEn, key, vars);

// Same harness as stages-panel-delete.test.tsx: mock the router + confirm hooks
// and assert on the STATIC markup. RosterEditor + NewEntrantFields are rendered
// in isolation, so only their own imports need stubbing.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));

const PERSONS = [
  { id: "p1", full_name: "Alice", dob: null, gender: null },
  { id: "p2", full_name: "Bob", dob: null, gender: null },
  { id: "p3", full_name: "Carol", dob: null, gender: null },
];

function member(id: string, name: string, extra: { dob?: string | null; gender?: string | null } = {}) {
  return {
    person_id: id,
    full_name: name,
    dob: extra.dob ?? null,
    gender: extra.gender ?? null,
    squad_number: null,
    default_position_key: null,
    is_captain: false,
    roles: [],
  };
}

const NO_ELIGIBILITY: EntrantsPanelEligibility = {
  category: null,
  age_min: null,
  age_max: null,
  eligibility_note: null,
};

function model(kind: EntrantKind): EffectiveEntrantModel {
  return {
    kinds: ["individual", "pair", "team"],
    defaultKind: kind,
    squadNumbers: true,
    captain: true,
    maxTeamMembers: null,
  };
}

function renderRoster(opts: {
  kind: string;
  members: ReturnType<typeof member>[];
  allowCaptain: boolean;
  allowSquadNumbers: boolean;
  eligibility?: EntrantsPanelEligibility;
}) {
  return renderToStaticMarkup(
    <RosterEditor
      kind={opts.kind}
      members={opts.members}
      persons={PERSONS}
      positionGroups={[]}
      roles={[]}
      canEdit={true}
      busy={false}
      allowCaptain={opts.allowCaptain}
      allowSquadNumbers={opts.allowSquadNumbers}
      entrantModel={model(opts.kind as EntrantKind)}
      eligibility={opts.eligibility ?? NO_ELIGIBILITY}
      conflictsFor={() => []}
      onSave={() => {}}
    />,
  );
}

function renderAddForm(m: { kinds: EntrantKind[]; defaultKind: EntrantKind }) {
  const em: EffectiveEntrantModel = {
    kinds: m.kinds,
    defaultKind: m.defaultKind,
    squadNumbers: true,
    captain: true,
    maxTeamMembers: null,
  };
  return renderToStaticMarkup(
    <NewEntrantFields
      persons={PERSONS}
      busy={false}
      onSubmit={async () => undefined}
      entrantModel={em}
    />,
  );
}

describe("RosterEditor — kind/model-aware roster", () => {
  it("individual roster: no captain, no squad number, no picker at cap", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice")],
      allowCaptain: true,
      allowSquadNumbers: true,
    });
    expect(html).not.toContain("captain");
    expect(html).not.toContain('placeholder="No."');
    expect(html).not.toContain(testMsg("entrants.roster.findPlayer"));
  });

  it("team roster with captain disabled by config hides the checkbox", () => {
    const html = renderRoster({
      kind: "team",
      members: [member("p1", "Alice")],
      allowCaptain: false,
      allowSquadNumbers: false,
    });
    expect(html).not.toContain("captain");
    expect(html).toContain(testMsg("entrants.roster.findPlayer"));
  });

  it("pair picker caps at 2 — a full pair hides the add picker but keeps Save reachable", () => {
    // Regression: the add-row and Save button used to be ONE block gated on
    // `!atCap`, so a pair sitting at its 2/2 cap (the ordinary steady state,
    // not just mid-edit) lost the Save button entirely — there was no way
    // off the screen except discarding whatever edit got it there.
    const html = renderRoster({
      kind: "pair",
      members: [member("p1", "Alice"), member("p2", "Bob")],
      allowCaptain: false,
      allowSquadNumbers: false,
    });
    expect(html).not.toContain(testMsg("entrants.roster.findPlayer"));
    expect(html).toContain(testMsg("entrants.roster.save"));
  });

  it("individual at cap (1/1) also keeps Save reachable", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice")],
      allowCaptain: true,
      allowSquadNumbers: true,
    });
    expect(html).not.toContain(testMsg("entrants.roster.findPlayer"));
    expect(html).toContain(testMsg("entrants.roster.save"));
  });
});

// RS011 — organiser-side eligibility gates: MISSING_DOB/MISSING_GENDER are
// advisory (amber), never a block, and only worth showing when the
// DIVISION's own rules actually need the field — requiresDob/requiresGender
// (@/lib/registration-rules), the SAME predicates the server-side gate
// evaluates against, not a second rule invented for display.
describe("RosterEditor — MISSING_DOB/MISSING_GENDER amber chips (RS011)", () => {
  const AGE_BAND: EntrantsPanelEligibility = { ...NO_ELIGIBILITY, age_min: 10, age_max: 18 };
  const MENS: EntrantsPanelEligibility = { ...NO_ELIGIBILITY, category: "mens" };

  it("a division with an age band chips a member with no dob", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice")],
      allowCaptain: false,
      allowSquadNumbers: false,
      eligibility: AGE_BAND,
    });
    expect(html).toContain(testMsg("divset.entrants.warning.missingDob"));
  });

  it("the SAME division does not chip a member who already has a dob", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice", { dob: "2010-01-01" })],
      allowCaptain: false,
      allowSquadNumbers: false,
      eligibility: AGE_BAND,
    });
    expect(html).not.toContain(testMsg("divset.entrants.warning.missingDob"));
  });

  it("a division with NO age band never chips a missing dob — nothing to be missing FOR", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice")],
      allowCaptain: false,
      allowSquadNumbers: false,
      eligibility: NO_ELIGIBILITY,
    });
    expect(html).not.toContain(testMsg("divset.entrants.warning.missingDob"));
  });

  it("a mens/womens/mixed division chips a member with no gender", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice")],
      allowCaptain: false,
      allowSquadNumbers: false,
      eligibility: MENS,
    });
    expect(html).toContain(testMsg("divset.entrants.warning.missingGender"));
  });

  it("the SAME division does not chip a member who already has a gender", () => {
    const html = renderRoster({
      kind: "individual",
      members: [member("p1", "Alice", { gender: "m" })],
      allowCaptain: false,
      allowSquadNumbers: false,
      eligibility: MENS,
    });
    expect(html).not.toContain(testMsg("divset.entrants.warning.missingGender"));
  });
});

// RS007/V380 — the entrants tab's eligibility badge used to read a
// permanently-`[]` prop ("UI-half, a separate wave" — [divSlug]/page.tsx's
// own comment), which killed the badge for EVERY division, including ones
// with a real category/age band. It now reads the real `divisions` columns
// (category/age_min/age_max/eligibility_note) instead of the retired jsonb
// `eligibility` array.
describe("eligibilityBadges — real columns, not the retired jsonb rules", () => {
  const NONE: EntrantsPanelEligibility = {
    category: null,
    age_min: null,
    age_max: null,
    eligibility_note: null,
  };

  it("no restriction at all -> no badges", () => {
    expect(eligibilityBadges(NONE, testMsg)).toEqual([]);
  });

  it("category 'open' is the SAME as null -> still no category badge (matches the hub row's own precedent)", () => {
    expect(eligibilityBadges({ ...NONE, category: "open" }, testMsg)).toEqual([]);
  });

  it("mens/womens/mixed each produce a category badge, reusing the hub row's own vocabulary", () => {
    expect(eligibilityBadges({ ...NONE, category: "mens" }, testMsg)).toEqual([testMsg("reg.hub.row.category.mens")]);
    expect(eligibilityBadges({ ...NONE, category: "womens" }, testMsg)).toEqual([
      testMsg("reg.hub.row.category.womens"),
    ]);
    expect(eligibilityBadges({ ...NONE, category: "mixed" }, testMsg)).toEqual([
      testMsg("reg.hub.row.category.mixed"),
    ]);
  });

  it("an age RANGE (both min and max) produces one range badge", () => {
    expect(eligibilityBadges({ ...NONE, age_min: 10, age_max: 18 }, testMsg)).toEqual([
      testMsg("reg.hub.row.ageBand.range", { min: 10, max: 18 }),
    ]);
  });

  it("age_max alone (the wizard's own 'age group' shape) produces a max-only badge", () => {
    expect(eligibilityBadges({ ...NONE, age_max: 15 }, testMsg)).toEqual([
      testMsg("reg.hub.row.ageBand.max", { max: 15 }),
    ]);
  });

  it("age_min alone produces a min-only badge", () => {
    expect(eligibilityBadges({ ...NONE, age_min: 35 }, testMsg)).toEqual([
      testMsg("reg.hub.row.ageBand.min", { min: 35 }),
    ]);
  });

  it("the note renders VERBATIM — organiser-authored text, never a translated label", () => {
    expect(eligibilityBadges({ ...NONE, eligibility_note: "School-registered students only" }, testMsg)).toEqual([
      "School-registered students only",
    ]);
  });

  it("category, age band and note all combine, in that order", () => {
    const badges = eligibilityBadges(
      {
        category: "womens",
        age_min: null,
        age_max: 15,
        eligibility_note: "School-registered students only",
      },
      testMsg,
    );
    expect(badges).toEqual([
      testMsg("reg.hub.row.category.womens"),
      testMsg("reg.hub.row.ageBand.max", { max: 15 }),
      "School-registered students only",
    ]);
  });
});

vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

// The full component render — proves the badge is actually WIRED INTO the
// JSX, not just that the pure derivation function above is correct in
// isolation (the exact class of bug the "[]" prop shipped: a correct
// column, never rendered).
describe("EntrantsPanel — the eligibility prop actually reaches the badge", () => {
  const BASE_PROPS = {
    divisionId: "div-1",
    entrants: [],
    canEdit: true,
    positionGroups: [],
    roles: [],
    entrantModel: {
      kinds: ["individual", "pair", "team"] as EntrantKind[],
      defaultKind: "individual" as EntrantKind,
      squadNumbers: true,
      captain: true,
      maxTeamMembers: null,
    } satisfies EffectiveEntrantModel,
    viewerPlan: "community" as const,
    divisionStatus: "setup",
  };

  it("renders category + age + note badges from a real eligibility prop", () => {
    // category: "mixed" (not "mens"/"womens") — renderToStaticMarkup HTML-
    // escapes apostrophes in text content ("Men's" -> "Men&#x27;s"), which
    // a plain .toContain() against the raw translated string cannot see
    // through. eligibilityBadges' own unit tests above already cover mens/
    // womens directly against the string, with no HTML serialisation in the
    // way; this test's job is only to prove the wiring reaches the JSX.
    const html = renderToStaticMarkup(
      <EntrantsPanel
        {...BASE_PROPS}
        eligibility={{
          category: "mixed",
          age_min: null,
          age_max: 15,
          eligibility_note: "School-registered students only",
        }}
      />,
    );
    expect(html).toContain(testMsg("reg.hub.row.category.mixed"));
    expect(html).toContain(testMsg("reg.hub.row.ageBand.max", { max: 15 }));
    expect(html).toContain("School-registered students only");
  });

  it("renders no eligibility banner at all when the division has no restriction", () => {
    const html = renderToStaticMarkup(
      <EntrantsPanel
        {...BASE_PROPS}
        eligibility={{ category: null, age_min: null, age_max: null, eligibility_note: null }}
      />,
    );
    expect(html).not.toContain(testMsg("divset.entrants.eligibility.label"));
  });
});

describe("NewEntrantFields — kind/model-aware add form", () => {
  it("single allowed kind hides the select; individual keeps a name field (name-only entrants stay possible)", () => {
    const html = renderAddForm({ kinds: ["individual"], defaultKind: "individual" });
    expect(html).not.toContain(">Kind<");
    // The journeys regression (e2e serial): organisers register name-only
    // entrants without person records — the field must stay, auto-filled
    // when a person IS picked.
    expect(html).toContain(">Name<");
    expect(html).toContain('placeholder="Alex Doe"');
    expect(html).toContain("Search players…");
  });

  it("single allowed kind renders a static caption for that kind", () => {
    const html = renderAddForm({ kinds: ["individual"], defaultKind: "individual" });
    expect(html).toContain("Individual");
  });

  it("multiple kinds render the kind chip group", () => {
    const html = renderAddForm({
      kinds: ["individual", "pair", "team"],
      defaultKind: "team",
    });
    expect(html).toContain(">Kind<");
    // team default keeps the manual name field
    expect(html).toContain(">Name<");
  });
});

// W7a app PR B Task 10 (R24 pick 6 "A"; Task 8 m3): a drawn americano's add form says which rounds the add redraws, before saving, and its
// button reads "Add and redraw"; with every round started it says none are left and the button stays the plain add.
describe("NewEntrantFields — the americano late-join notice", () => {
  const em: EffectiveEntrantModel = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null };
  // Fix round 2 (m5): the notice speaks only once one person is picked (Alice), so these drive the form as the organiser does.
  const form = (plan: { firstRound: number; lastRound: number } | "mexicano" | null, pick: readonly string[] = ["p1"]) => {
    const island = renderIsland(NewEntrantFields, { persons: PERSONS, busy: false, onSubmit: async () => undefined, entrantModel: em, americanoLateJoin: plan } as never);
    for (const id of pick) (propsOf(island.tree().find((el) => el.type === "button" && propsOf(el)["data-person"] === id)!).onClick as () => void)();
    const byId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
    const note = byId("entrants-americano-late-note");
    const out = { note: note === undefined ? null : textOf(note), hint: byId("entrants-americano-late-pick") !== undefined, submit: textOf(byId("entrants-add-submit")!) };
    island.unmount?.();
    return out;
  };

  it("R24 pick 6: rounds X–Y redrawn, rounds 1–W stay, and the button reads Add and redraw", () => {
    const f = form({ firstRound: 5, lastRound: 7 });
    expect(f.note).toContain(testMsg("entrants.americanoLate.redrawMany", { from: 5, to: 7, name: "Alice" }));
    expect(f.note).toContain(testMsg("entrants.americanoLate.stayMany", { to: 4 }));
    expect(f.submit).toBe(testMsg("entrants.americanoLate.submit"));
  });

  it("Task 8 m3: every round started - no rounds to redraw, the plain add button", () => {
    const f = form({ firstRound: 8, lastRound: 7 });
    expect(f.note).toContain(testMsg("entrants.americanoLate.noneLeft", { name: "Alice" }));
    expect(f.note).not.toContain("8–7");
    expect(f.submit).toBe(testMsg("entrants.add.submit"));
  });

  it("T15 F10 m-13 a drawn mexicano: the pick hint until one person is picked, never a redraw notice, always the plain add", () => {
    const [bare, picked] = [form("mexicano", []), form("mexicano", ["p1"])];
    expect([bare.note, bare.hint], "a name alone").toEqual([null, true]);
    expect([picked.note, picked.hint], "one person picked").toEqual([null, false]);
    expect([bare.submit, picked.submit]).toEqual([testMsg("entrants.add.submit"), testMsg("entrants.add.submit")]);
  });

  it("no drawn americano: no notice, no hint, the plain add", () => {
    const f = form(null);
    expect([f.note, f.hint]).toEqual([null, false]);
    expect(f.submit).toBe(testMsg("entrants.add.submit"));
  });

  it("fix round 2 (m5): the notice only with ONE person picked; a name alone, a pair or a team gets the pick hint and the plain add", () => {
    const plan = { firstRound: 5, lastRound: 7 };
    // G5 #63: a pair has no picker any more - its two people are TYPED names, so its case drives the two name boxes.
    const cases: [label: string, model: EffectiveEntrantModel, pick: string[], notice: boolean, typed?: [string, string]][] = [
      ["individual, Alice picked (positive control)", em, ["p1"], true],
      ["individual, a name typed with no person", em, [], false],
      ["pair, two names typed", { ...em, kinds: ["pair"], defaultKind: "pair" }, [], false, ["Alice", "Bob"]],
      ["team, one picked", { ...em, kinds: ["team"], defaultKind: "team", maxTeamMembers: 4 }, ["p1"], true],
      ["team, two picked", { ...em, kinds: ["team"], defaultKind: "team", maxTeamMembers: 4 }, ["p1", "p2"], false],
    ];
    let checked = 0;
    for (const [label, model, pick, notice, typed] of cases) {
      const island = renderIsland(NewEntrantFields, { persons: PERSONS, busy: false, onSubmit: async () => undefined, entrantModel: model, americanoLateJoin: plan } as never);
      for (const id of pick) (propsOf(island.tree().find((el) => el.type === "button" && propsOf(el)["data-person"] === id)!).onClick as () => void)();
      const byId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
      typed?.forEach((value, i) => (propsOf(byId(`entrants-add-pair-${i + 1}`)!).onChange as (e: unknown) => void)({ target: { value } }));
      expect(byId("entrants-americano-late-note") !== undefined, `${label}: the notice`).toBe(notice);
      expect(byId("entrants-americano-late-pick") !== undefined, `${label}: the hint`).toBe(!notice);
      if (!notice) expect(textOf(byId("entrants-americano-late-pick")!), label).toBe(testMsg("entrants.americanoLate.pickPerson"));
      const submit = textOf(byId("entrants-add-submit")!);
      expect(submit, `${label}: the button`).toBe(notice ? testMsg("entrants.americanoLate.submit") : testMsg("entrants.add.submit"));
      checked++;
      island.unmount?.();
    }
    expect(checked).toBe(cases.length);
  });
});
