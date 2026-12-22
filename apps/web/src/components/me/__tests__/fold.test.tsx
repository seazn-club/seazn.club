// The row on the player home that opens what is under it (a sport's divisions, the draws somebody plays in alone).
import { describe, expect, it } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { Fold } from "../fold";

describe("Fold", () => {
  it("starts closed; its button opens and closes what it names, and says which it is", () => {
    const island = renderIsland(Fold, { label: "By division", about: "sport-heading", testId: "t", children: "the divisions" });
    const states: unknown[] = [];
    for (let press = 0; press < 3; press++) {
      const button = island.tree().find((el) => el.type === "button")!;
      const body = island.tree().find((el) => propsOf(el).id === propsOf(button)["aria-controls"])!;
      expect(textOf(body), "what the button names is what it opens").toBe("the divisions");
      states.push([textOf(button), propsOf(button)["aria-expanded"], propsOf(body).hidden]);
      (propsOf(button).onClick as () => void)();
    }
    expect(states).toEqual([
      ["By division", false, true],
      ["By division", true, false],
      ["By division", false, true],
    ]);
    const button = island.tree().find((el) => el.type === "button")!;
    expect(propsOf(button).type, "never submits a form").toBe("button");
    expect(propsOf(button)["aria-describedby"], "eleven of them on one page: each says whose it is").toBe("sport-heading");
  });
});
