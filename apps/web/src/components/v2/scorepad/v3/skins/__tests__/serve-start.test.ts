// Who serves first in table tennis and volleyball, asked as part of starting on a phone. The engine has no entry for it before the first point, so the
// answer is not sent: the Start goes out alone, and the pad gets the answer for its first point (`serve-pick.ts`). What the pad does with it is in
// `phone/__tests__/{tabletennis,volleyball}-pad.test.tsx`.
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { StartTossQuestion, useStartWithToss, type StartWithToss, type StartWithTossInput } from "../../start-match-control";
import { ChoiceDock } from "../../detail-dock";
import type { DockChip, DockSpec } from "../../types";
import { serveSlot } from "../serve-pick";

const HOME = { id: "H", name: "Falcons" };
const AWAY = { id: "A", name: "Harbour Sharks" };
const started = (key: string) => {
  const engine = (builtinModules as readonly AnySportModule[]).find((one) => one.key === key)!;
  const events: EventEnvelope[] = [makeEnvelope(0, { type: "core.start", payload: {} } as never)];
  return foldMatch(engine as never, engine.configSchema.parse({}) as never, defaultLineupPair(engine.positions), events);
};

function page(over: Partial<StartWithTossInput>) {
  const [onStart, onTossThenStart] = [vi.fn(), vi.fn()];
  let now: StartWithToss | undefined;
  function Page(props: StartWithTossInput) {
    const start = useStartWithToss(props);
    now = start;
    return start.asking ? createElement(StartTossQuestion, { home: HOME, away: AWAY, msg: (key: string) => key, start }) : createElement("button", { type: "button", onClick: start.press });
  }
  const island = renderIsland(Page, { sportKey: "", state: null, onStart, onTossThenStart, ...over });
  return {
    onStart,
    onTossThenStart,
    start: () => now!,
    press: () => (propsOf(island.tree().find((one) => one.type === "button")!).onClick as () => void)(),
    dock: () => {
      const question = island.tree().find((one) => one.type === StartTossQuestion);
      if (question === undefined) return null;
      const dock = propsOf(walk(StartTossQuestion(question.props as Parameters<typeof StartTossQuestion>[0])).find((one) => one.type === ChoiceDock)!);
      return { spec: dock.spec as DockSpec, choose: dock.onChoose as (chip: DockChip) => void };
    },
  };
}

describe.each(["tabletennis", "volleyball"])("%s", (sportKey) => {
  it("on a phone Start asks, with both names; the Start goes out alone and the pad has the answer", async () => {
    const one = page({ sportKey, cricketToss: true });
    one.press();
    expect(one.onStart).not.toHaveBeenCalled();
    const { spec, choose } = one.dock()!;
    expect([spec.title, spec.chips.map(({ labelText }) => labelText)]).toEqual(["pad.tennis.start.toss.title", ["Falcons", "Harbour Sharks"]]);
    choose(spec.chips[1]!);
    await vi.waitFor(() => expect(one.dock()).toBeNull());
    expect([one.onStart.mock.calls.length, one.onTossThenStart.mock.calls.length, one.start().picks]).toEqual([1, 0, { [serveSlot(1, 0, 0)]: "away" }]);
  });

  it.each([
    { name: "on a tablet or a computer", over: {} },
    { name: "in a match that has started", over: { cricketToss: true, state: started(sportKey) } },
  ])("$name a press only starts", ({ over }) => {
    const one = page({ sportKey, ...over });
    one.press();
    expect([one.onStart.mock.calls.length, one.dock()]).toEqual([1, null]);
  });
});
