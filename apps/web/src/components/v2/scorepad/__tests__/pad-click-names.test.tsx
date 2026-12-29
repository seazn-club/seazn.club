// A press on a scoring pad sends no person's name to PostHog. The REAL posthog-js under the REAL client file (_real-posthog.ts) hears a click on each
// button of the REAL pads, and what is read is each event as it leaves.
//
// Every engine sport at desktop width, each with two players for sides and players in its line-ups; on a phone, football's sheet of scorers, which
// stands for all: the phone pads share one frame.
import { describe, expect, it, vi } from "vitest";
import { boot, choose, documentStub, events, installRealPosthog, visit } from "@/lib/__tests__/_real-posthog";
import { ELSEWHERE, MATCH_PAGE, NAMELESS_AT_THE_START, naming, ORIGIN, pageOf, phone, SPORTS, wide } from "./_pad-page";

// The SDK looks at the browser once, when it is imported, and the pad imports it: `boot` brings the real one in, once there is a browser.
vi.mock("posthog-js", () => ({ default: {} }));
installRealPosthog();

/** Every button of this markup is pressed on that page. `raw`: what the SDK made of each press; `sent`: what left. `copied`: words are selected there, and
 *  copied from each button instead, with the SDK's own option to take them along switched on. */
async function pressAll(markup: string, page: string, copied?: string) {
  const [does, called] = copied === undefined ? ["click", "$autocapture"] : ["copy", "$copy_autocapture"];
  visit(page);
  choose("accepted");
  vi.stubGlobal("MouseEvent", class {});
  Object.assign(window, { getComputedStyle: () => ({ getPropertyValue: () => "" }), getSelection: () => copied ?? "" });
  const listeners: ((e: unknown) => void)[] = [];
  vi.spyOn(documentStub, "addEventListener").mockImplementation(((type: string, listener: (e: unknown) => void) => type === does && listeners.push(listener)) as never);
  const client = await boot();
  const raw: string[] = [];
  const before = client.config.before_send as (e: unknown) => unknown;
  client.config.before_send = ((e: unknown) => (raw.push(JSON.stringify(e)), before(e))) as never;
  if (copied !== undefined) client.set_config({ autocapture: { capture_copied_text: true } });
  // The project's own setting, which the shared rig holds back: PostHog records clicks.
  client.autocapture!.onRemoteConfig({ autocapture_opt_out: false } as never);
  expect(client.autocapture!.isEnabled && listeners.length, `premise: the SDK listens for a ${does}`).toBe(1);
  raw.length = events.length = 0;
  const buttons = pageOf(markup).filter((el) => el.tagName === "BUTTON");
  for (const target of buttons) for (const listener of listeners) listener({ type: does, target });
  const clicks = events.filter((e) => e.event === called);
  expect(clicks.length, "each press is still an event").toBe(buttons.length);
  return { raw: raw.filter((e) => e.includes(`"${called}"`)), sent: clicks };
}

describe("a press on a pad", () => {
  it.each(SPORTS)("%s, desktop: every button is still counted, by its own name, and nobody's name is in it", async (sport) => {
    const { raw, sent } = await pressAll(wide(sport), MATCH_PAGE);
    expect(raw.length, "anti-vacuity: buttons pressed").toBeGreaterThan(3);
    expect(naming(raw).length > 0, "anti-vacuity: the SDK itself takes a name along").toBe(!NAMELESS_AT_THE_START.includes(sport));
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
    expect(sent.filter((e) => /attr__data-(testid|role|tile-id|key)="[^"]+"/.test(String(e.properties.$elements_chain))).length, "which button it was").toBe(sent.length);
  });

  it("on a phone, the sheet that asks who scored", async () => {
    const { raw, sent } = await pressAll(phone(), `${ORIGIN}/score/dl_secret`);
    expect(naming(raw).length, "anti-vacuity: both players' buttons").toBeGreaterThanOrEqual(2);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  it.each([["desktop", () => wide("badminton")], ["phone", phone]] as const)("a pad on a page we do not know yet (%s) keeps the names too", async (_width, markup) => {
    const { raw, sent } = await pressAll(markup(), ELSEWHERE);
    expect(naming(raw).length).toBeGreaterThan(0);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  const LINEUP = '<section data-testid="lineup"><button data-testid="lineup-remove" title="Remove Ximena Jarrow" aria-label="Remove Ximena Jarrow">x <span>Ximena Jarrow</span></button></section>';
  it.each([
    ["the match page", MATCH_PAGE],
    ["a scorer's own link", `${ORIGIN}/score/dl_secret`],
  ])("nor in what is beside the pad on %s", async (_name, page) => {
    const { raw, sent } = await pressAll(LINEUP, page);
    expect(naming(raw)).toHaveLength(1);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  it("nor in the words that somebody copies from a pad", async () => {
    const { raw, sent } = await pressAll('<div data-role="pad-v3"><button data-tile-id="goal-home">Goal</button></div>', MATCH_PAGE, "Zuleika Quint");
    expect(naming(raw), "anti-vacuity: the SDK takes the copied words along").toHaveLength(1);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
    expect(sent[0]!.properties, "the rest of the event is there").toMatchObject({ $copy_type: "copy" });
  });

  it("what stays: the elements, their places, and an own name of the pad's that has the shape of one", async () => {
    const { sent } = await pressAll('<main id="m"><div data-role="v3-tiles"><i>a</i><button data-tile-id="goal-home" data-key="Zuleika Quint" data-player="p-1" aria-label="Goal, Zuleika &quot;Zu;div.x&quot; Quint" class="px-3 hover:x">Zuleika Quint</button></div></main>', MATCH_PAGE);
    const { $elements_chain, $elements, $event_type, $pathname, ...rest } = sent[0]!.properties;
    expect({ $elements_chain, $event_type, $pathname }).toEqual({
      $elements_chain:
        'button:attr__data-tile-id="goal-home"nth-child="2"nth-of-type="1";div:attr__data-role="v3-tiles"nth-child="1"nth-of-type="1";main:nth-child="1"nth-of-type="1";body:nth-child="1"nth-of-type="1"',
      $event_type: "click",
      $pathname: "/o/lakeside/c/spring-cup/d/open/f/12",
    });
    expect($elements).toEqual([
      { tag_name: "button", "attr__data-tile-id": "goal-home", nth_child: 2, nth_of_type: 1 },
      { tag_name: "div", "attr__data-role": "v3-tiles", nth_child: 1, nth_of_type: 1 },
      { tag_name: "main", nth_child: 1, nth_of_type: 1 },
      { tag_name: "body", nth_child: 1, nth_of_type: 1 },
    ]);
    expect(rest).not.toHaveProperty("$el_text");
  });

  it("a press anywhere else keeps its words", async () => {
    const { sent } = await pressAll('<div><a href="/pricing"></a><button aria-label="See prices">Start free</button></div>', `${ORIGIN}/en/pricing`);
    expect(sent[0]!.properties).toMatchObject({ $el_text: "Start free" });
    expect(sent[0]!.properties.$elements_chain).toContain('attr__aria-label="See prices"');
  });
});
