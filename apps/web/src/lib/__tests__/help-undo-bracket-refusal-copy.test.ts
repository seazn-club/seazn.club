// Truth-in-copy guard (W6 app PR B Task 0, fix round 1, M2): the Undo and redo help page tells an organiser what a double elimination's
// refusal says ("This step can't be undone: the saved copy of this bracket has lines ..."). The sentence is quoted from the English
// dictionary through the refusal table the server and the History panel both read, never retyped, so a change to the sentence or its key
// moves this test; and the page must name the control the sentence sends the organiser to.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "@/dictionaries/en/ui.json";
import { DOUBLE_ELIM_REFUSALS, type DoubleElimRefusalCode } from "@/lib/double-elim-refusals";

const PAGE = readFileSync(join(process.cwd(), "content/help/scheduling/undo.md"), "utf8");
const dict = en as Record<string, string>;
const CODE: DoubleElimRefusalCode = "DE_SNAPSHOT_HAS_NO_LANE";

describe("help: the Undo and redo page quotes the double-elimination snapshot refusal as the product says it", () => {
  it("the page holds the dictionary's sentence verbatim, in bold, and the control it points to exists", () => {
    const sentence = dict[DOUBLE_ELIM_REFUSALS[CODE].key];
    expect(typeof sentence, `the dictionary has ${DOUBLE_ELIM_REFUSALS[CODE].key}`).toBe("string");
    expect(sentence!.length, "anti-vacuity: the sentence is not empty").toBeGreaterThan(20);
    expect(PAGE, "the page quotes the sentence verbatim in bold").toContain(`**${sentence}**`);
    // The sentence names "Rebuild fixtures": the control must still carry that label in the dictionary.
    const control = /Use (.+?) to draw/.exec(sentence!)?.[1];
    expect(control, "the sentence names a control").toBeDefined();
    expect(Object.values(dict), `a dictionary entry is exactly "${String(control)}"`).toContain(control);
  });
});
