// Plan limits PR 2, task B4: the help page that describes the organiser's entrant-limit lines (registration/waitlist.md, "Where your plan's
// limit shows") says only what the lines do. Each claim is tied to the product it describes, never to a table typed here:
//   - "four fifths" is the near band's own rule, read by driving the model at the boundary (`planCapNotice`);
//   - **Full · join the waiting list** is the dictionary's own sentence (`register.capacity.fullWaitlist`);
//   - **Promote from waitlist** is the Registrants row's own button label (`reg.hub.registrants.detail.actions.promote`);
//   - the Community figure is a token, so the page follows a re-cut.
// Single-sport reason: the lines are sport-blind (a limit on places), the page's claims are about the lines.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import { planCapNotice, type PlanCapNoticeInput } from "@/lib/plan-cap-notice";
import { helpArticleBySlug } from "./_help-copy";

const EN = enUi as unknown as Record<string, string>;
const md = () => helpArticleBySlug("registration/waitlist");
const section = (): string => {
  const text = md();
  const start = text.indexOf("## Where your plan's limit shows");
  expect(start, "the section exists").toBeGreaterThan(-1);
  const end = text.indexOf("\n## ", start + 5);
  return text.slice(start, end < 0 ? undefined : end).replace(/\s+/g, " ");
};

const CAP = 50; // any figure whose 80% is a whole number, so both sides of the boundary are plain counts
// Pro's own figure (`proFigure`, D8b): a stand-in above the limit, as the model's own suite does - the near line is what Pro raises the
// limit TO, so a figure at or below the limit would be no line at all. Worked from the rule "the lower of Pro's figure and the format's
// maximum" (the format here has none), not read back from the code under test.
const PRO = CAP * 2;
const base = (held: number): PlanCapNoticeInput => ({
  planCap: CAP, capOwner: "plan", formatMax: null, proFigure: PRO, doorCap: CAP, onlineBinder: null, size: null, promotionOk: true, startField: held, started: false,
  held, waiting: 0, paid: 0, feeMinor: null, takesCard: false, feeLocked: false, fromBps: null, toBps: null, currency: "usd",
});

describe("registration/waitlist.md: where your plan's limit shows", () => {
  it("'four fifths' is where the near line begins: 40 of 50 is near, 39 is not", () => {
    expect(section()).toContain("From four fifths of the limit");
    expect(CAP % 5, "premise: four fifths of the limit is a whole number of places (40 of 50)").toBe(0);
    expect(planCapNotice(base(40)).limit, "the near line says what Pro raises the limit to").toMatchObject({ kind: "near", held: 40, cap: CAP, max: PRO });
    expect(planCapNotice(base(39)).limit.kind).toBe("none");
  });

  it("the at-the-limit line says how many wait and offers a way up; room with people waiting promotes nobody and says so", () => {
    const at = planCapNotice({ ...base(CAP), waiting: 3 });
    expect(at.limit).toMatchObject({ kind: "at", waiting: 3, offer: "upgrade" });
    expect(section()).toContain("The line says the division is full and how many entries are waiting for a place, and offers a way to raise the limit");
    const room = planCapNotice({ ...base(10), waiting: 3 });
    expect(room.waiting).toEqual({ kind: "room", waiting: 3 });
    expect(section()).toContain("Raising the limit promotes nobody by itself");
    // A withdrawal DOES promote (the page's own "When a place frees" says so), so neither the line nor the page may say nobody is promoted.
    expect(md()).toContain("When a confirmed entry is withdrawn, the first entry on the waiting list is promoted automatically");
    expect(section(), "the exception is named").toContain("A place freed by a withdrawal is different: it is filled from the waiting list on its own");
    expect(`${EN["planCap.roomWaiting.other"]} ${EN["planCap.roomAction.other"]}`, "the line sends the organiser to the waiting list and claims no 'nobody'").not.toMatch(/nobody|no one/i);
    expect(EN["planCap.roomAction.other"]).toContain("waiting list");
    expect(section(), "the page calls them entries, as the line does").toContain("entries are waiting for a place");
  });

  it("what the limit counts: entrants plus sign-ups let in; a capacity counts the entries holding a place instead (the databases suite proves both counts)", () => {
    const text = section();
    expect(text).toContain("It counts entrants, plus sign-ups that were let in and are not entrants yet");
    expect(text).toContain("A capacity counts differently: it counts the entries that hold a place, so an entrant you added yourself counts towards the plan's limit but not towards a capacity");
    expect(text, "the false claim that both count the same places is gone").not.toContain("the same places a capacity does");
  });

  it("a limit that is not the plan's offers nothing, and a started division has no plan line, as the page says", () => {
    const special = planCapNotice({ ...base(CAP), capOwner: "special", waiting: 1 });
    expect(special.limit.kind).toBe("specialAt");
    expect(JSON.stringify(special.limit)).not.toContain("upgrade");
    expect(planCapNotice({ ...base(CAP + 5), started: true }).limit.kind).toBe("none");
    expect(section()).toContain("A division that has started shows no plan limit line");
    // "says how many to remove before it can start": a field past the format's maximum is a formatOver line, and its sentence says to remove.
    const over = planCapNotice({ ...base(60), formatMax: 50, doorCap: null, planCap: null, capOwner: "plan" }); // startField follows held: 60 entrants
    expect(over.limit).toEqual({ kind: "formatOver", held: 60, max: 50 });
    expect(EN["planCap.formatOver.other"]).toMatch(/Remove \{count\} entrants to start it/);
    expect(section()).toContain("says how many to remove before it can start");
  });

  it("the labels it names are the product's own", () => {
    const text = section();
    expect(text).toContain(`**${EN["register.capacity.fullWaitlist"]}**`);
    expect(text).toContain(`**${EN["reg.hub.registrants.detail.actions.promote"]}**`);
    expect(text, "the Community figure is a token, so a re-cut moves the page").toContain("{{plan:entrants.per_division.max:community}}");
    expect(text, "the page names the two places the line is drawn").toContain("**Entrants** tab");
  });
});
