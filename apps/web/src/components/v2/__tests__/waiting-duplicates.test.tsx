// What the Players list shows of a read that is still going on: the last one that arrived. React keeps a list back while something in it that was
// already on screen waits for a new answer, so nothing on screen may be given a pending one. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { WaitingDuplicatesProvider } from "@/components/v2/waiting-duplicates";
import type { WaitingDuplicates } from "@/server/usecases/person-duplicates";

type Answer = Promise<WaitingDuplicates | null>;
function read() {
  let arrive!: (pairs: number) => void;
  let breakOff!: (why: Error) => void;
  const answer: Answer = new Promise((done, fail) => {
    arrive = (pairs) => done({ pairs, sameDob: false });
    breakOff = fail;
  });
  return { answer, arrive, breakOff };
}
const settled = () => new Promise((later) => setTimeout(later, 0));

describe("the answer the list is given", () => {
  const drive = (answer: Answer) => {
    const island = renderIsland(WaitingDuplicatesProvider, { answer, children: null });
    return { given: () => propsOf(island.tree()[0]!).value, refresh: (next: Answer) => island.rerender({ answer: next, children: null }) };
  };

  it("is the first one from the start, and after that each new one once it has arrived", async () => {
    const [first, second] = [read(), read()];
    const list = drive(first.answer);
    expect(list.given(), "the first is waited for where it is shown").toBe(first.answer);
    first.arrive(2);
    await settled();
    list.refresh(second.answer);
    await settled();
    expect(list.given(), "a player was added: the bar stays as it was").toBe(first.answer);
    second.arrive(3);
    await vi.waitFor(() => expect(list.given()).toBe(second.answer));
  });

  it("is never an older one that arrives late, nor one that broke off", async () => {
    const [first, slow, latest, broken] = [read(), read(), read(), read()];
    first.arrive(1);
    const list = drive(first.answer);
    list.refresh(slow.answer);
    list.refresh(latest.answer);
    latest.arrive(3);
    await vi.waitFor(() => expect(list.given()).toBe(latest.answer));
    slow.arrive(2);
    await settled();
    expect(list.given()).toBe(latest.answer);
    list.refresh(broken.answer);
    broken.breakOff(new Error("connection closed"));
    await settled();
    expect(list.given()).toBe(latest.answer);
  });
});
