// A whole match on a phone pad, for the sports with a clock and periods: each entry is made, taken back while the pad still holds it, made again, taken
// back once the server has it, and then made for good. A helper, not a suite.
import { expect } from "vitest";
import { HOLD_MS } from "../../../queue";
import type { Spec } from "./_ledger";
import { all, pass, plain, type mount } from "./_pad-rig";

type Pad = Awaited<ReturnType<typeof mount>>;

/** The line of the players who are off, for each team, without what is there for a screen reader. */
export const offNow = (html: string): readonly string[] =>
  [...html.matchAll(/data-role="phone-running"[^>]*>([\s\S]*?)<\/div>/g)].map(([, inside]) => plain(inside!.replace(/<span class="sr-only">[^<]*<\/span>/g, "")));

/** The board and its keys, without the line of the last tap: what an Undo has to bring back. The players' ids are in "~", which is in no word of a pad. */
export const look = (pad: Pad) => {
  const html = pad.html();
  const texts = (role: string) => all(html, "data-role", role).map(({ text }) => text);
  expect(html, "no player's id is on the board").not.toContain("~");
  return {
    clock: [...texts("phone-clock-digits"), ...texts("phone-clock-words")],
    strength: [...html.matchAll(/data-role="phone-clock-beside"[^>]*>([\s\S]*?)<\/div>/g)].map(([, numbers]) => plain(numbers!)),
    off: offNow(html),
    scores: texts("phone-score"),
    kicks: [...html.matchAll(/data-mark="(\w+)"/g)].map(([, mark]) => mark),
    result: texts("phone-result"),
    keys: [...html.matchAll(/<button[^>]*\sdata-key="([^"]+)"[^>]*>/g)].map(([tag, id]) => `${id}${tag.includes('disabled=""') ? " (off)" : ""}`),
  };
};

export const choose = async (pad: Pad, attribute: string, value: string) => {
  await pad.tap(attribute, value);
  await pass(400);
};
/** A key, and the sheet it opens. */
export const open = async (pad: Pad, key: string, title: string) => {
  await pad.key(key);
  await pass(400);
  expect(pad.sheet()).toBe(title);
};

/** The steps through a match, on pads that `mount` opens. */
export function matchWalk<P extends Pad>(mount: (opened: readonly Spec[]) => Promise<P>) {
  const steps: string[] = [];
  /**
   * Done, and taken back at once; done again, and taken back once the server has it; then done for good. After each Undo the board is what it was,
   * and so is what counts on the server. `entries`: how many it makes, each with an Undo of its own. `keep: false`: it is done only to be taken back.
   */
  const step = async (pad: Pad, name: string, act: () => Promise<void>, after: () => void, { entries = 1, keep = true }: { entries?: number; keep?: boolean } = {}) => {
    const before = { look: look(pad), counts: pad.server.standing() };
    for (const wait of [0, HOLD_MS * 2]) {
      await act();
      expect(pad.sheet(), `${name}: nothing is open`).toBeNull();
      after();
      await pass(wait);
      if (wait > 0) expect(pad.server.standing().length, `${name}: the server has it`).toBe(before.counts.length + entries);
      for (let i = 0; i < entries; i++) {
        await pad.key("undo");
        await pass(1_000);
      }
      expect({ look: look(pad), counts: pad.server.standing() }, `${name}: taken back after ${wait} ms`).toEqual(before);
    }
    steps.push(name);
    if (!keep) return;
    await act();
    after();
    await pass(HOLD_MS * 2);
  };
  /** One part of the match, from where the part before it ended: its steps, and then what the server has. */
  const part = async (before: readonly Spec[], count: number, ledger: readonly Spec[], play: (pad: P) => Promise<void>) => {
    steps.length = 0;
    const pad = await mount([["core.start"], ...before]);
    await play(pad);
    expect(pad.server.standing()).toEqual(ledger.map(([type, payload]) => ({ type, payload })));
    expect(steps, "steps taken, each with two Undos").toHaveLength(count);
  };
  return { step, part };
}
