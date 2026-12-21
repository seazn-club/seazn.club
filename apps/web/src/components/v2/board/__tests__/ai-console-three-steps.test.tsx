// AI schedule is ask, response, apply (owner, 2026-12-06): three steps along
// the top, one way forward from the response, one Apply button at the end.
//
// Happy path only: the markup an organiser sees at each of the three steps.
// The real click-through (ask, read, apply, undo) is e2e/ai-architect.spec.ts.
//
// Assertions anchor on `="`: React serialises an omitted prop as `"$undefined"`,
// so a bare `data-*` probe passes in both states.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dict } from "@/lib/i18n-constants";
import { DictProvider } from "@/components/i18n/dict-provider";
import { ApplyStep, ScheduleStep, Stepper } from "../ai-console";
import { aiSteps, initialAiConsoleState, type AiConsoleState } from "../ai-console-state";
import type { AiConsoleFixture } from "../ai-diff";
import type { AiPlanResponse } from "@/server/api-v1/schemas";
import en from "@/dictionaries/en/ui.json";

const enDict = en as Record<string, string>;

const F1 = "11111111-1111-1111-1111-111111111111";

const fixtures: AiConsoleFixture[] = [
  {
    id: F1,
    stage_id: "st-1",
    scheduled_at: null,
    court_label: null,
    code: "R1·1",
    matchup: "Ackerman vs Bright",
    isFinal: false,
    isJunior: false,
    status: "scheduled",
    home_entrant_id: "en-a",
    away_entrant_id: "en-b",
  },
];

const plan = {
  proposal: [{ fixture_id: F1, scheduled_at: "2026-08-01T09:00:00.000Z", court_label: "Court 1" }],
  unschedulable: [],
  warnings: [],
  blocking: [],
  assumptions: [],
  diff: { moved: [], placed: [F1], unscheduled: [], unchanged: [] },
  explanations: [],
  summary: "Placed one match.",
  usage: { input_tokens: 10, output_tokens: 20, repair_rounds: 0 },
  credits: 1,
} as unknown as AiPlanResponse;

/** Resolve against the real en dictionary so a missing key shows up as the key
 *  itself rather than silently passing. */
function msg(key: string, vars?: Record<string, string | number>): string {
  const raw = enDict[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m)) : raw;
}

const asMsg = msg as never;

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <DictProvider dict={enDict as unknown as Dict} locale="en">
      {node}
    </DictProvider>,
  );
}

const withPlan = (step: AiConsoleState["step"]): AiConsoleState => ({
  ...initialAiConsoleState,
  step,
  run: "proposal",
  schedulePlan: plan,
});

describe("AI schedule: ask, response, apply", () => {
  it("shows three steps, and the response goes on to apply", () => {
    expect(aiSteps()).toEqual(["brief", "schedule", "apply"]);

    // The stepper along the top: three numbered steps, in this order.
    const stepper = render(<Stepper state={withPlan("schedule")} onGoto={() => {}} msg={asMsg} />);
    const titles = [...stepper.matchAll(/<button[^>]*title="([^"]*)"/g)].map((m) => m[1]);
    expect(titles).toEqual([msg("board.ai.step.brief"), msg("board.ai.step.schedule"), msg("board.ai.step.apply")]);

    // The response: one way forward, and it is Apply.
    const response = render(
      <ScheduleStep tz="UTC"
        state={withPlan("schedule")}
        dispatch={() => {}}
        msg={asMsg}
        fixtures={fixtures}
        courts={2}
        busy={false}
        traceNonce={0}
        onPulse={() => {}}
      />,
    );
    expect([...response.matchAll(/data-next-step="([^"]*)"/g)].map((m) => m[1])).toEqual(["apply"]);

    // Apply: one button, the schedule goes on the board.
    const apply = render(
      <ApplyStep
        state={withPlan("apply")}
        plan={plan}
        currency="usd"
        fixtures={fixtures}
        settingsReady
        applying={false}
        applyResult={null}
        undoing={false}
        undone={false}
        onApply={() => {}}
        onDiscard={() => {}}
        onUndo={() => {}}
        onReRunRefine={() => {}}
        msg={asMsg}
      />,
    );
    expect(apply.match(new RegExp(`${msg("board.ai.apply.schedule")}</button>`, "g"))).toHaveLength(1);
    expect(apply).toContain(msg("board.ai.apply.willSchedule", { n: 1 }));
  });
});
