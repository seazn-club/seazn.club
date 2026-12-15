// The chess demo island's server render (chess-demo.tsx): what a visitor sees before script runs, or without it. Taps are
// proven in the browser (the e2e walkthrough); this suite has no DOM. The labels are a fixture built from the island's own
// key list, so the suite does not wait on the dictionaries (they gain `sport.chess.demo.*` in a later task).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChessDemo, halfPoints } from "../chess-demo";
import { CHESS_DEMO_LABEL_KEYS, chessDemoLabels } from "../chess-demo-labels";
import { CHESS_RULES } from "@/lib/marketing/chess-rules";
import { DEMO_METHODS, openingOnline, shown, type Result } from "@/lib/marketing/chess-demo-model";
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";

// A fixture, not copy: the strings only need their {placeholders} to be where the island fills them.
const TEMPLATES: Record<string, string> = {
  board: "Board {n}",
  closes: "Check-in closes {time}",
  extend: "+{minutes} min ({left} left)",
  answer: "Added {minutes} minutes to board {board}",
};
const dict = Object.fromEntries(CHESS_DEMO_LABEL_KEYS.map((k) => [`sport.chess.demo.${k}`, TEMPLATES[k] ?? `label:${k}`]));
const labels = chessDemoLabels(dict);
const PLAYERS = { white: "Ana Petrova", black: "Ben Okafor" };

const html = renderToStaticMarkup(<ChessDemo labels={labels} rules={CHESS_RULES} players={PLAYERS} />);
const textOf = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The opening tag of the element carrying a test id, or "" when there is none. */
const tagOf = (h: string, id: string) => h.match(new RegExp(`<[a-z]+[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
/** Minutes after midnight as the clock face the demo draws. Written out here, not read back from the island. */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

describe("ChessDemo server render: the opening state", () => {
  it("is the demo, in Online Chess mode, with the mode switch as two pressed-state buttons", () => {
    expect(tagOf(html, "chess-demo")).not.toBe("");
    expect(tagOf(html, "chess-mode-online")).toContain('aria-pressed="true"');
    expect(tagOf(html, "chess-mode-otb")).toContain('aria-pressed="false"');
    expect(tagOf(html, "chess-mode-online")).toMatch(/^<button[^>]*type="button"/);
    expect(tagOf(html, "chess-mode-otb")).toMatch(/^<button[^>]*type="button"/);
  });

  it("shows Round 1: board 1 waiting with its closing time, +5 min with its presses left, and the camera chip; board 2 in play", () => {
    const o = openingOnline();
    const waiting = o.boards.find((b) => b.state === "waiting")!;
    const playing = o.boards.find((b) => b.state === "play")!;
    expect([waiting.id, playing.id]).toEqual([1, 2]);

    expect(html).toContain("label:round");
    expect(html).toContain(`Board ${waiting.id}`);
    expect(html).toContain(`Board ${playing.id}`);
    expect(html).toContain("label:waiting");
    expect(html).toContain("label:play");
    expect(html).toContain(`Check-in closes ${clock(waiting.closesAt)}`);

    const extend = html.match(/<button[^>]*data-testid="chess-extend-1"[^>]*>([^<]*)<\/button>/);
    expect(extend, "the +5 min button of board 1").not.toBeNull();
    expect(extend![1]).toBe(`+${CHECKIN_EXTEND_STEP_MINUTES} min (${CHECKIN_EXTEND_MAX} left)`);
    expect(tagOf(html, "chess-extend-2"), "a board in play has nothing to extend").toBe("");

    expect(tagOf(html, "chess-camera-1")).not.toBe("");
    expect(textOf(html)).toContain("label:camera");
  });

  it("has the answer line as a polite live region, empty until a press happens", () => {
    const tag = tagOf(html, "chess-answer");
    expect(tag).toContain('aria-live="polite"');
    expect(html).toMatch(/data-testid="chess-answer"[^>]*><\/[a-z]+>/);
    expect(html).not.toContain("Added");
  });

  it("keeps the over-the-board pad out of the markup until it is chosen", () => {
    for (const id of ["chess-result-white", "chess-result-draw", "chess-result-black", "chess-undo"]) expect(tagOf(html, id), id).toBe("");
    expect(html).not.toContain("label:hint");
  });

  it("has no form, no link and no price: the hero's own two buttons are the only calls to action", () => {
    expect(html).not.toMatch(/<form[\s>]/);
    expect(html).not.toMatch(/<a[\s>]/);
    expect(html).not.toContain("href=");
    expect(textOf(html)).not.toMatch(/[$£€]\s?\d/);
  });

  it("every button is a real button, and none is a submit", () => {
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const b of buttons) expect(b).toContain('type="button"');
  });
});

describe("the points the pad shows", () => {
  it("halves the engine's half-points: a win reads 1, a draw ½, a loss 0", () => {
    const p = CHESS_RULES.points;
    expect([halfPoints(p.win), halfPoints(p.draw), halfPoints(p.loss)]).toEqual(["1", "½", "0"]);
  });

  it("halves any count the same way, so a different scoring still reads right", () => {
    expect([0, 1, 2, 3, 4].map(halfPoints)).toEqual(["0", "½", "1", "1½", "2"]);
  });

  it("each result's two sides read 1-0, ½-½ and 0-1, from the model's own shown()", () => {
    const want: Record<Result, [string, string]> = { white: ["1", "0"], draw: ["½", "½"], black: ["0", "1"] };
    let checked = 0;
    for (const r of Object.keys(want) as Result[]) {
      const s = shown(r, CHESS_RULES.points)!;
      expect([halfPoints(s.white), halfPoints(s.black)], r).toEqual(want[r]);
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("chessDemoLabels", () => {
  it("reads every key of the list from sport.chess.demo.*, once each, and none is empty", () => {
    expect(CHESS_DEMO_LABEL_KEYS.length).toBeGreaterThan(0);
    expect(new Set(CHESS_DEMO_LABEL_KEYS).size).toBe(CHESS_DEMO_LABEL_KEYS.length);
    expect(Object.keys(labels).sort()).toEqual([...CHESS_DEMO_LABEL_KEYS].sort());
    for (const k of CHESS_DEMO_LABEL_KEYS) expect(labels[k], k).toBe(dict[`sport.chess.demo.${k}`]);
  });

  it("has an ending label for every method the demo offers", () => {
    const ids = [...DEMO_METHODS.win, ...DEMO_METHODS.draw];
    expect(ids.length).toBe(3);
    for (const id of ids) expect(CHESS_DEMO_LABEL_KEYS as readonly string[], id).toContain(`method.${id}`);
  });

  it("every key in the list is one the island actually uses", () => {
    const src = readFileSync(join(__dirname, "..", "chess-demo.tsx"), "utf8");
    let used = 0;
    for (const k of CHESS_DEMO_LABEL_KEYS) {
      // the ending labels are read as method.<id> from DEMO_METHODS, so they are looked up by their prefix
      const spelled = k.startsWith("method.") ? "method." : k;
      expect(src.includes(`l.${spelled}`) || src.includes(`l["${spelled}`) || src.includes(`l[\`${spelled}`), k).toBe(true);
      used++;
    }
    expect(used).toBe(CHESS_DEMO_LABEL_KEYS.length);
  });
});

describe("the island stays light", () => {
  // The engine is hundreds of kilobytes; the page reads it on the server and hands the island plain data. A value import of
  // chess-rules or any import of @seazn/engine would put it in the browser bundle. `import type` is erased and is fine.
  const importsOf = (file: string) => {
    const src = readFileSync(join(__dirname, "..", file), "utf8");
    return [...src.matchAll(/^import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)].map((m) => ({ type: !!m[1], from: m[3]! }));
  };

  it.each(["chess-demo.tsx", "chess-demo-labels.ts"])("%s imports neither the engine nor chess-rules as a value", (file) => {
    const imports = importsOf(file);
    expect(imports.length, `the scan found no imports in ${file}`).toBeGreaterThan(0);
    for (const i of imports) {
      expect(i.from, file).not.toMatch(/^@seazn\/engine/);
      if (/chess-rules/.test(i.from)) expect(i.type, `${file} imports chess-rules as a value`).toBe(true);
    }
  });
});
