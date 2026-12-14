// The one-press "Start the knockout" / "Start the Super groups" flow (P1 group 3, walkthrough #1 and #2): when a source stage
// offers it, what a press does, and what it says when a press is refused. Expected sentences are read from the dictionary
// files and the rules are written from the task brief, never derived from the functions under test.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StageKind } from "@/server/api-v1/schemas/common";
import { ApiV1Error } from "@/lib/client-v1";
import { ADVANCE_SOURCE_KINDS, advanceOffer, nextStageBySeq, proposalStatusByStage, runAdvance, type AdvanceOffer } from "@/lib/advance-stage";
import { advanceErrorText } from "@/lib/advance-stage-error";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";

const read = (locale: Locale, ns: "ui" | "errors") =>
  JSON.parse(readFileSync(resolve(__dirname, `../../dictionaries/${locale}/${ns}.json`), "utf8")) as Dict;

type Stage = Parameters<typeof advanceOffer>[0]["stage"];

const take = [{ kind: "topNPerGroup", n: 2 }];
const stage = (over: Partial<Stage> & Pick<Stage, "id" | "seq">): Stage => ({
  kind: "group",
  name: `Stage ${over.id}`,
  status: "active",
  progression: null,
  ...over,
});
const setupFrom = (source: "previous" | { stageId: string }, timing: string | null = "setup"): Record<string, unknown> | null =>
  timing === null ? null : { sources: [{ stage: source, take }], placement: "rank_order", timing };

/** The offer for `source` in `stages`, with a source that has matches and nothing open unless the case says otherwise. */
const offerFor = (
  stages: Stage[],
  source: Stage,
  over: Partial<Pick<Parameters<typeof advanceOffer>[0], "fixtureCount" | "unfinished" | "proposalStatus">> = {},
) => advanceOffer({ stage: source, stages, fixtureCount: 6, unfinished: 0, proposalStatus: undefined, ...over });

const SOURCE_KINDS_BY_RULE = ["group", "league", "swiss"];
const KNOCKOUT_KINDS_BY_RULE = ["knockout", "double_elim", "stepladder", "page_playoff"];

describe("advanceOffer", () => {
  it("offer table: only a group, league or Swiss stage feeding a setup knockout (or a group feeding groups), unconfirmed", () => {
    expect([...ADVANCE_SOURCE_KINDS].sort()).toEqual(SOURCE_KINDS_BY_RULE);
    let checked = 0;
    let offered = 0;
    for (const sourceKind of StageKind.options) {
      for (const nextKind of StageKind.options) {
        for (const timing of ["setup", "on_complete", null]) {
          for (const proposalStatus of [undefined, "draft", "stale", "confirmed"] as const) {
            const source = stage({ id: "a", seq: 1, kind: sourceKind });
            const next = stage({ id: "b", seq: 2, kind: nextKind, name: "Next", progression: setupFrom("previous", timing) });
            const got = offerFor([source, next], source, { proposalStatus });
            const wantTarget = KNOCKOUT_KINDS_BY_RULE.includes(nextKind)
              ? "knockout"
              : nextKind === "group" && sourceKind === "group"
                ? "group"
                : null;
            const allowed =
              SOURCE_KINDS_BY_RULE.includes(sourceKind) && timing === "setup" && wantTarget !== null && proposalStatus !== "confirmed";
            const cell = `${sourceKind} -> ${nextKind} (${timing}, ${proposalStatus})`;
            if (allowed) {
              expect(got, cell).toEqual({
                nextStageId: "b",
                nextStageName: "Next",
                target: wantTarget,
                // What Add stage offers, so what a deleted next stage could be put back as.
                restorable: ["knockout", "stepladder", "double_elim"].includes(nextKind),
                unfinished: 0,
                waitingOn: null,
                state: "finish",
              });
              offered++;
            } else {
              expect(got, cell).toBeNull();
            }
            checked++;
          }
        }
      }
    }
    console.info(`advance offer table: ${checked} cells checked, ${offered} offered`);
    expect(checked).toBe(StageKind.options.length ** 2 * 3 * 4);
    // 3 source kinds x 4 knockout kinds x 3 unconfirmed statuses, plus group -> group x 3.
    expect(offered).toBe(3 * 4 * 3 + 3);
  });

  it("no offer for a source with no matches", () => {
    const source = stage({ id: "a", seq: 1 });
    const stages = [source, stage({ id: "b", seq: 2, kind: "knockout", progression: setupFrom("previous") })];
    expect(offerFor(stages, source, { fixtureCount: 0 })).toBeNull();
    expect(offerFor(stages, source, { fixtureCount: 1 }), "positive pair").not.toBeNull();
  });

  it("no offer for knockout-only, single-stage, or on_complete", () => {
    const ko = stage({ id: "a", seq: 1, kind: "knockout" });
    expect(offerFor([ko], ko), "knockout only").toBeNull();
    const only = stage({ id: "a", seq: 1, kind: "league" });
    expect(offerFor([only], only), "single stage").toBeNull();
    const src = stage({ id: "a", seq: 1 });
    expect(offerFor([src, stage({ id: "b", seq: 2, kind: "knockout", progression: setupFrom("previous", "on_complete") })], src)).toBeNull();
    // The last stage of a graph has no next one, whatever it declares itself.
    const last = stage({ id: "b", seq: 2, kind: "knockout", progression: setupFrom("previous") });
    expect(offerFor([src, last], last), "the knockout itself").toBeNull();
    expect(offerFor([], src), "an empty graph").toBeNull();
  });

  it("only the next stage by seq counts, and only when one of its sources is this stage", () => {
    const a = stage({ id: "a", seq: 1 });
    const b = stage({ id: "b", seq: 2, kind: "league" });
    const c = stage({ id: "c", seq: 3, kind: "knockout", progression: setupFrom({ stageId: "a" }) });
    // a's next stage is b (no progression), even though c reads a. b's next is c, which does not read b.
    expect(offerFor([c, b, a], a)).toBeNull();
    expect(offerFor([c, b, a], b)).toBeNull();
    expect(nextStageBySeq([c, b, a], a)?.id).toBe("b");
    expect(nextStageBySeq([c, b, a], c)).toBeUndefined();
    // Positive pair: an explicit source naming the stage right before it.
    const direct = stage({ id: "b", seq: 2, kind: "knockout", progression: setupFrom({ stageId: "a" }) });
    expect(offerFor([a, direct], a)?.nextStageId).toBe("b");
  });

  it("names the other unfinished source, and reads the state off the source stage", () => {
    const sources = [
      { stage: { stageId: "a" }, take },
      { stage: { stageId: "b" }, take },
    ];
    const next = stage({ id: "c", seq: 3, kind: "knockout", progression: { sources, placement: "rank_order", timing: "setup" } });
    const b = stage({ id: "b", seq: 2 });
    const open = [stage({ id: "a", seq: 1, name: "Group A day" }), b, next];
    expect(offerFor(open, b)).toMatchObject({ waitingOn: "Group A day", state: "finish" });
    const done = [stage({ id: "a", seq: 1, status: "complete" }), b, next];
    expect(offerFor(done, b)).toMatchObject({ waitingOn: null, state: "finish" });
    const finished = stage({ id: "b", seq: 2, status: "complete" });
    expect(offerFor([open[0]!, finished, next], finished)).toMatchObject({ waitingOn: "Group A day", state: "open" });
  });

  it("carries the number of matches still to finish", () => {
    const source = stage({ id: "a", seq: 1 });
    const stages = [source, stage({ id: "b", seq: 2, kind: "knockout", progression: setupFrom("previous") })];
    expect(offerFor(stages, source, { unfinished: 3 })?.unfinished).toBe(3);
  });
});

describe("proposalStatusByStage — the division page's hand-over", () => {
  it("keys each loaded proposal's status by its stage, and leaves out a stage with none", () => {
    const stages = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(proposalStatusByStage(stages, [{ status: "draft" }, null, { status: "confirmed" }])).toEqual({ a: "draft", c: "confirmed" });
    // The proposals are not loaded at all for a viewer: the list is empty, not misaligned.
    expect(proposalStatusByStage(stages, [])).toEqual({});
    expect(proposalStatusByStage([], [])).toEqual({});
  });

  it("the division page builds the prop from the proposals it loads and hands it to StagesPanel", () => {
    const page = readFileSync(resolve(__dirname, "../../app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx"), "utf8");
    expect(page).toContain("proposalStatusByStage(seedingStages, seedProposals)");
    const at = page.indexOf("<StagesPanel");
    expect(at, "premise: the page mounts the panel").toBeGreaterThan(-1);
    const mount = page.slice(at, page.indexOf("/>", at));
    expect(mount).toContain("proposalStatus={proposalStatus}");
  });
});

const OFFER: AdvanceOffer = {
  nextStageId: "n1",
  nextStageName: "Knockout",
  target: "knockout",
  restorable: true,
  unfinished: 0,
  waitingOn: null,
  state: "finish",
};

/** The two requests a press may make, recorded in order. */
function doors(completeAnswer: { completed?: boolean; already_complete?: boolean; seed_proposal?: unknown } = { completed: true }) {
  const calls: string[] = [];
  return {
    calls,
    complete: vi.fn(async () => {
      calls.push("complete");
      return completeAnswer;
    }),
    propose: vi.fn(async () => {
      calls.push("propose");
      return {};
    }),
  };
}

describe("runAdvance — one press", () => {
  it("press completes then does not compute again when the answer carries a draft", async () => {
    const d = doors({ completed: true, seed_proposal: { id: "p", status: "draft" } });
    expect(await runAdvance(OFFER, undefined, d)).toBe("drawn");
    expect(d.calls).toEqual(["complete"]);
  });

  it("completes, then computes, when the answer carries no draft", async () => {
    const d = doors({ completed: true });
    expect(await runAdvance(OFFER, undefined, d)).toBe("drawn");
    expect(d.calls).toEqual(["complete", "propose"]);
  });

  it("stops when the completion says the stage is not ready", async () => {
    const d = doors({ completed: false });
    expect(await runAdvance(OFFER, undefined, d)).toBe("not_ready");
    expect(d.calls).toEqual(["complete"]);
  });

  // Review I4: another press or tab completed it first. `completed: false` there is not a refusal.
  it("treats an already completed stage as completed: it asks for the draft, or says which source it still waits on", async () => {
    const done = { completed: false, already_complete: true, seed_proposal: null };
    const d = doors(done);
    expect(await runAdvance(OFFER, undefined, d)).toBe("drawn");
    expect(d.calls).toEqual(["complete", "propose"]);
    expect(await runAdvance({ ...OFFER, waitingOn: "Group B" }, undefined, doors(done))).toBe("waiting");
  });

  it("stops at another open source, after completing this one", async () => {
    const d = doors();
    expect(await runAdvance({ ...OFFER, waitingOn: "Group B" }, undefined, d)).toBe("waiting");
    expect(d.calls).toEqual(["complete"]);
  });

  it("complete source with a live draft sends no request", async () => {
    const d = doors();
    expect(await runAdvance({ ...OFFER, state: "open" }, "draft", d)).toBe("drawn");
    expect(d.calls).toEqual([]);
  });

  it("stale or missing draft posts seed-proposal once", async () => {
    let checked = 0;
    for (const status of [undefined, "stale"] as const) {
      const d = doors();
      expect(await runAdvance({ ...OFFER, state: "open" }, status, d)).toBe("drawn");
      expect(d.calls, String(status)).toEqual(["propose"]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a refused request is the caller's to say: it is not swallowed", async () => {
    const d = doors();
    d.complete.mockRejectedValueOnce(new ApiV1Error("x", 422, "SCHEDULE_LOCKED"));
    await expect(runAdvance(OFFER, undefined, d)).rejects.toThrow("x");
    expect(d.calls).toEqual([]);
  });
});

const RAW = "raw server english that must never reach the desk";

describe("advanceErrorText", () => {
  const cases: { label: string; err: () => unknown; want: (ui: Dict, errors: Dict) => string }[] = [
    {
      label: "unknown code",
      err: () => new ApiV1Error(RAW, 422, "SOMETHING_NEW"),
      want: (ui) => ui["schedule.error.advanceFailed"] as string,
    },
    { label: "a plain Error", err: () => new Error(RAW), want: (ui) => ui["schedule.error.advanceFailed"] as string },
    { label: "a thrown string", err: () => RAW, want: (ui) => ui["schedule.error.advanceFailed"] as string },
    {
      // Review round 3: permanent on a finished source, so never "reload and press again".
      label: "STAGE_NOT_READY for no named reason",
      err: () => new ApiV1Error(RAW, 409, "STAGE_NOT_READY"),
      want: (ui) => t(ui, "schedule.error.seedingFailed", { reason: ui["schedule.error.completedSeedingSetupFaultSupport"] as string }),
    },
    {
      label: "a frozen timetable",
      err: () => new ApiV1Error(RAW, 422, "SCHEDULE_LOCKED"),
      want: (ui) => ui["stage.error.scheduleFrozen"] as string,
    },
    {
      label: "a seeding code keeps its own sentence",
      err: () => new ApiV1Error(RAW, 422, "SEEDING_SLOTS_MISMATCH", { restorable: true }),
      want: (_ui, errors) => errors["seeding.SEEDING_SLOTS_MISMATCH"] as string,
    },
    {
      label: "completed, but the draw was refused",
      err: () => new ApiV1Error(RAW, 409, "STAGE_COMPLETED_SEEDING_FAILED", { cause: "SCHEDULE_LOCKED" }),
      want: (ui) => t(ui, "schedule.error.completedSeedingFailed", { reason: ui["stage.error.scheduleFrozen"] as string }),
    },
  ];

  it("unknown error code shows the generic sentence, not the server text", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const ui = read(locale, "ui");
      const errors = read(locale, "errors");
      const msg = (key: MessageKey, vars?: Record<string, string | number>) => t(ui, key, vars);
      const msgPlural = (base: string, count: number, vars?: Record<string, string | number>) => plural(ui, base, count, locale, vars);
      for (const c of cases) {
        const want = c.want(ui, errors);
        expect(want, `${locale}/${c.label}: premise - the dictionary has the sentence`).toEqual(expect.any(String));
        const got = advanceErrorText(c.err(), msg, msgPlural, locale, false);
        expect(got, `${locale}/${c.label}`).toBe(want);
        expect(got, `${locale}/${c.label}: never the raw text`).not.toContain("raw server english");
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * cases.length);
  });
});
