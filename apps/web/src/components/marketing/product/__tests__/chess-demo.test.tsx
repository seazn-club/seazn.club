// The chess demo island's server render (chess-demo.tsx): what each of the four beats puts on the page. Taps are proven in the
// browser (the e2e walkthrough); this suite has no DOM, so each beat is drawn by handing the island the state the model's own
// reducer reaches (`initial`), the same path a visitor's taps take. The labels are a fixture built from the island's own key
// list, so the suite does not wait on the dictionaries; the locale test reads the four real ones.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChessDemo, NEVER_ASKED, halfPoints } from "../chess-demo";
import { CHESS_DEMO_LABEL_KEYS, chessDemoLabels } from "../chess-demo-labels";
import { CHESS_RULES } from "@/lib/marketing/chess-rules";
import { OPERA_GAME } from "@/lib/marketing/chess-demo-game";
import { RESULT_METHOD, STEPS, moveText, openingDemo, reduce, type Action, type Demo, type DemoPlayers } from "@/lib/marketing/chess-demo-model";
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";

// The product's own board (chessground) is client-only and reached through next/dynamic, so a node render paints nothing in its
// place. This stub stands where it stands and prints the props the island hands it, so the suite can read what the island
// PASSES: the FEN and last move for the ply on show, and the view-only flags. What the board then draws is chessground's, and
// is proven in the browser (the e2e walkthrough).
vi.mock("next/dynamic", async () => {
  const React = await import("react");
  return {
    default: () =>
      function StubBoard(props: Record<string, unknown>) {
        const last = props.lastMove as [string, string] | null;
        return React.createElement("div", {
          "data-testid": "stub-board",
          "data-fen": props.fen,
          "data-last": last ? last.join("") : "none",
          "data-orientation": props.orientation,
          "data-movable": String(props.movable),
          "data-view-only": String(props.viewOnly),
          "data-sync-key": String(props.syncKey),
          "data-label": props.label,
          "data-t": typeof props.t,
          "data-on-move": typeof props.onMove,
        });
      },
  };
});

// A fixture, not copy: the strings only need their {placeholders} to be where the island fills them.
const TEMPLATES: Record<string, string> = {
  board: "Board {n}",
  closes: "Check-in closes {time}",
  extend: "+{minutes} min ({left} left)",
  answer: "Added {minutes} minutes to board {board}",
  stepStatus: "Step {n}: {name}",
  after: "After {move}",
  boardLabel: "Board [{state}] [{white}] [{black}]",
  validatedLine: "Validated: {count} moves",
  won: "{name} won",
  ending: "{method}, move {n}",
  movedUp: "Up {n}",
};
const dict = Object.fromEntries(CHESS_DEMO_LABEL_KEYS.map((k) => [`sport.chess.demo.${k}`, TEMPLATES[k] ?? `label:${k}`]));
const labels = chessDemoLabels(dict);
const PLAYERS: DemoPlayers = { white: "Ana Petrova", black: "Ben Okafor", others: ["Cleo Marsh", "Dev Rao"] };
const TOTAL = OPERA_GAME.plies.length;

/** The state the model reaches by the visitor's own taps. */
const reach = (...actions: Action[]) => actions.reduce((s, a) => reduce(s, a, TOTAL), openingDemo());
const IN = { type: "checkIn", side: "black" } as const;
const at = (step: number, ply = 0): Demo => {
  let s = reach(IN);
  while (s.step < step) s = reduce(s, { type: "next" }, TOTAL);
  return reduce(s, { type: "seek", ply }, TOTAL);
};
const draw = (initial?: Demo) => renderToStaticMarkup(<ChessDemo labels={labels} rules={CHESS_RULES} players={PLAYERS} game={OPERA_GAME} initial={initial} />);

const textOf = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The opening tag of the element carrying a test id, or "" when there is none. */
const tagOf = (h: string, id: string) => h.match(new RegExp(`<[a-z]+[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
/** The inner HTML of the element carrying a test id (these elements do not nest their own tag). */
const innerOf = (h: string, id: string) => h.match(new RegExp(`<([a-z]+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`))?.[2] ?? "";
/** Minutes after midnight as the clock face the demo draws. Written out here, not read back from the island. */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const count = (h: string, re: RegExp) => (h.match(re) ?? []).length;
/** One attribute's value from an opening tag, or null. */
const attrOf = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null;

describe("ChessDemo server render: the stepper (every beat)", () => {
  it("has four step buttons, only the active one aria-current, none after it enabled (the 4 beats checked)", () => {
    let checked = 0;
    for (const step of STEPS) {
      const html = draw(at(step));
      for (const n of STEPS) {
        const tag = tagOf(html, `chess-step-${n}`);
        expect(tag, `step ${n} on beat ${step}`).toMatch(/^<button[^>]*type="button"/);
        expect(tag.includes('aria-current="step"'), `aria-current of step ${n} on beat ${step}`).toBe(n === step);
        // Forward only through Next: a step ahead cannot be tapped. A step behind can.
        expect(/\sdisabled(=|\s|>)/.test(tag), `disabled of step ${n} on beat ${step}`).toBe(n > step);
        checked++;
      }
      expect(tagOf(html, `chess-beat-${step}`), `the card of beat ${step}`).not.toBe("");
      for (const other of STEPS.filter((n) => n !== step)) expect(tagOf(html, `chess-beat-${other}`), `beat ${other} on beat ${step}`).toBe("");
    }
    expect(checked).toBe(16);
  });

  it("names each step with its own label, and keeps the status line as a polite live region", () => {
    const html = draw(at(2));
    for (const n of STEPS) {
      // The number is read with the name ("2 label:step2"), not hidden from a screen reader: on a phone only the name is clipped away.
      const inner = innerOf(html, `chess-step-${n}`);
      expect(inner).toContain(`label:step${n}`);
      expect(inner).toMatch(new RegExp(`<i>${n}</i> <span>label:step${n}</span>`));
      expect(inner).not.toContain("aria-hidden");
    }
    expect(tagOf(html, "chess-status")).toContain('aria-live="polite"');
    expect(innerOf(html, "chess-status")).toBe("Step 2: label:step2");
  });

  it("has one link, the over-the-board pointer, no form and no price; every button is a real button", () => {
    for (const step of STEPS) {
      const html = draw(at(step));
      expect([...html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map((m) => m[1]), `links on beat ${step}`).toEqual(["#otb"]);
      expect(tagOf(html, "chess-otb-link")).not.toBe("");
      expect(html).not.toMatch(/<form[\s>]/);
      expect(textOf(html)).not.toMatch(/[$£€]\s?\d/);
      const buttons = html.match(/<button[^>]*>/g) ?? [];
      expect(buttons.length).toBeGreaterThanOrEqual(5);
      for (const b of buttons) expect(b).toContain('type="button"');
    }
  });
});

describe("ChessDemo server render: beat 1, check-in (the opening state)", () => {
  const html = draw();

  it("opens here: Board 1, White checked in, Black not here yet with a Check in button, and the camera chip", () => {
    expect(tagOf(html, "chess-demo")).toContain('data-step="1"');
    expect(textOf(html)).toContain("Board 1");
    expect(innerOf(html, "chess-chip-white")).toBe("label:here");
    expect(innerOf(html, "chess-chip-black")).toBe("label:missing");
    expect(tagOf(html, "chess-checkin-white"), "White is already in").toBe("");
    expect(innerOf(html, "chess-checkin-black")).toContain("label:checkIn");
    expect(tagOf(html, "chess-camera")).not.toBe("");
    expect(innerOf(html, "chess-camera")).toBe("label:camera");
    expect(textOf(html)).toContain(PLAYERS.white);
    expect(textOf(html)).toContain(PLAYERS.black);
  });

  it("shows the check-in deadline and +5 min with its presses left, both from the declared constants", () => {
    const s = openingDemo();
    expect(innerOf(html, "chess-closes")).toBe(`Check-in closes ${clock(s.closesAt)}`);
    expect(innerOf(html, "chess-extend")).toBe(`+${CHECKIN_EXTEND_STEP_MINUTES} min (${CHECKIN_EXTEND_MAX} left)`);
  });

  it("has Next disabled with the reason beside it, and the answer line as a polite live region, empty until a press", () => {
    expect(tagOf(html, "chess-next")).toMatch(/\sdisabled(=|\s|>)/);
    expect(tagOf(html, "chess-next")).toMatch(/aria-describedby="[^"]+"/);
    expect(innerOf(html, "chess-gate")).toBe("label:gate");
    expect(tagOf(html, "chess-answer")).toContain('aria-live="polite"');
    expect(innerOf(html, "chess-answer")).toBe("");
  });

  it("with Black checked in: Next is enabled, the gate, the Check in button and +5 min are gone", () => {
    const both = draw(reach(IN));
    expect(tagOf(both, "chess-next")).not.toMatch(/\sdisabled(=|\s|>)/);
    for (const id of ["chess-gate", "chess-checkin-black", "chess-extend", "chess-extend-none"]) expect(tagOf(both, id), id).toBe("");
    expect(innerOf(both, "chess-chip-black")).toBe("label:here");
  });

  it("after the cap the +5 min button is a sentence, and after one press the answer line says what was added", () => {
    const one = draw(reach({ type: "extend" }));
    expect(innerOf(one, "chess-answer")).toBe(`Added ${CHECKIN_EXTEND_STEP_MINUTES} minutes to board 1`);
    expect(innerOf(one, "chess-extend")).toBe(`+${CHECKIN_EXTEND_STEP_MINUTES} min (${CHECKIN_EXTEND_MAX - 1} left)`);
    const spent = draw(reach(...Array.from({ length: CHECKIN_EXTEND_MAX }, (): Action => ({ type: "extend" }))));
    expect(tagOf(spent, "chess-extend")).toBe("");
    expect(innerOf(spent, "chess-extend-none")).toBe("label:extendNone");
  });
});

describe("ChessDemo server render: beat 2, the game on Seazn's board", () => {
  const html = draw(at(2));

  it("draws the start on the product's board: the starting FEN, no last move, View-only, the position described to a screen reader", () => {
    const wrapper = tagOf(html, "chess-board");
    expect(wrapper).toContain('role="img"');
    expect(wrapper).toMatch(/aria-label="Board \[label:start\] \[label:white: [^"]*label:piece\.k e1[^"]*\] \[label:black: [^"]*label:piece\.k e8[^"]*\]"/);
    const board = tagOf(html, "stub-board");
    expect(board, "the island mounts the board").not.toBe("");
    expect(attrOf(board, "data-fen")).toBe(OPERA_GAME.fens[0]);
    expect(attrOf(board, "data-last")).toBe("none");
    expect(attrOf(board, "data-orientation")).toBe("white");
    // The same string the wrapper carries is the board's own name.
    expect(attrOf(board, "data-label")).toBe(attrOf(wrapper, "aria-label"));
    expect(html, "the island draws no board of its own").not.toMatch(/data-square=|data-piece=/);
  });

  it("hands the board a view-only configuration: nothing movable, never re-synced, a move handler that does nothing, a translator that is never asked", () => {
    const board = tagOf(html, "stub-board");
    expect(attrOf(board, "data-view-only")).toBe("true");
    expect(attrOf(board, "data-movable")).toBe("false");
    expect(attrOf(board, "data-sync-key")).toBe("0");
    expect(attrOf(board, "data-on-move")).toBe("function");
    expect(attrOf(board, "data-t")).toBe("function");
    // View-only never opens the promotion picker, the only place the board reads its translator: asked, it refuses by name.
    expect(() => NEVER_ASKED("externalPlay.room.promote.title")).toThrow(/externalPlay\.room\.promote\.title/);
  });

  it("every ply hands the board the position and the last move of THAT ply, taken from the game: 34 positions checked", () => {
    let checked = 0;
    for (let n = 0; n <= TOTAL; n++) {
      const page = draw(at(2, n));
      const board = tagOf(page, "stub-board");
      expect(attrOf(board, "data-fen"), `the FEN at ply ${n}`).toBe(OPERA_GAME.fens[n]);
      const move = n === 0 ? null : OPERA_GAME.plies[n - 1]!;
      expect(attrOf(board, "data-last"), `the last move at ply ${n}`).toBe(move ? `${move.from}${move.to}` : "none");
      // The accessible name rides with the position: the same wrapper, rebuilt for the ply.
      expect(attrOf(tagOf(page, "chess-board"), "data-ply"), `the wrapper at ply ${n}`).toBe(String(n));
      checked++;
    }
    expect(checked).toBe(TOTAL + 1);
  });

  it("the beats that are not the game mount no board", () => {
    let checked = 0;
    for (const step of [1, 3, 4] as const) {
      expect(tagOf(draw(at(step)), "stub-board"), `beat ${step}`).toBe("");
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("lists every move, two to a row, with no move marked as current at the start (17 rows, 33 plies)", () => {
    const moves = innerOf(html, "chess-moves");
    expect(count(moves, /<li>/g)).toBe(Math.ceil(TOTAL / 2));
    expect(count(moves, /data-ply="/g)).toBe(TOTAL);
    expect(count(moves, /aria-current/g)).toBe(0);
    for (const p of OPERA_GAME.plies) expect(moves).toContain(`>${p.san}<`);
  });

  it("mid-game: the move just played is marked, the last-move squares are lit, and the position is the one after it", () => {
    const ply = 9;
    const mid = draw(at(2, ply));
    const move = OPERA_GAME.plies[ply - 1]!;
    expect(mid.match(/<span[^>]*data-ply="9"[^>]*>/)![0]).toContain('aria-current="true"');
    expect(count(mid, /aria-current="true"/g)).toBe(1);
    expect(innerOf(mid, "chess-ply")).toBe(`After ${moveText(ply, move.san)}`);
    expect(tagOf(mid, "chess-board")).toContain(`After ${moveText(ply, move.san)}`);
    expect(attrOf(tagOf(mid, "stub-board"), "data-last")).toBe(`${move.from}${move.to}`);
    expect(tagOf(mid, "chess-back")).toContain('aria-disabled="false"');
    // The position really moved: every capture in the score sheet takes a piece off the board the island passes along.
    const piecesAt = (n: number) => attrOf(tagOf(draw(at(2, n)), "stub-board"), "data-fen")!.split(" ")[0]!.replace(/[^a-zA-Z]/g, "").length;
    const takenBy = (n: number) => OPERA_GAME.plies.slice(0, n).filter((p) => p.san.includes("x")).length;
    expect(takenBy(8), "the game has captures by ply 8").toBeGreaterThan(0);
    expect([0, 7, 8].map(piecesAt)).toEqual([0, 7, 8].map((n) => 32 - takenBy(n)));
  });

  it("at the last move Forward is disabled, the board gets the mate position, and the description has Black's king on e8", () => {
    const end = draw(at(2, TOTAL));
    expect(attrOf(tagOf(end, "stub-board"), "data-fen")).toBe(OPERA_GAME.fens.at(-1));
    expect(attrOf(tagOf(end, "stub-board"), "data-last")).toBe("d1d8");
    expect(tagOf(end, "chess-forward")).toContain('aria-disabled="true"');
    expect(tagOf(end, "chess-back")).toContain('aria-disabled="false"');
    expect(tagOf(end, "chess-board")).toMatch(/label:black: [^"]*label:piece\.k e8/);
    expect(tagOf(end, "chess-seek")).toContain(`value="${TOTAL}"`);
  });

  it("names the game as played on Seazn's board", () => {
    expect(textOf(html)).toContain("label:played");
    expect(textOf(html)).not.toContain("label:validatedChip");
  });
});

describe("ChessDemo server render: beat 3, validated", () => {
  const html = draw(at(3));

  it("lists every move as checked, then the validated line with the move count, and says it is an illustration", () => {
    expect(count(innerOf(html, "chess-checks"), /<li\b/g)).toBe(TOTAL);
    expect(count(innerOf(html, "chess-checks"), /✓/g)).toBe(TOTAL);
    expect(innerOf(html, "chess-validated")).toBe(`Validated: ${TOTAL} moves`);
    expect(innerOf(html, "chess-illustration")).toBe("label:illustration");
    expect(textOf(html)).toContain("label:movesChecked");
  });

  it("carries both chips: played on Seazn's board, validated on Lichess", () => {
    expect(textOf(html)).toContain("label:played");
    expect(innerOf(html, "chess-validated-chip")).toBe("label:validatedChip");
  });

  it("is still a flow step: no result yet, and no network-shaped markup (no form, no iframe, no script)", () => {
    expect(tagOf(html, "chess-result")).toBe("");
    expect(tagOf(html, "chess-standings")).toBe("");
    expect(html).not.toMatch(/<(iframe|script|form|img)[\s>]/);
  });
});

describe("ChessDemo server render: beat 4, the result", () => {
  const html = draw(at(4));
  const p = CHESS_RULES.points;

  it("states the winner and how it ended: the mate, on the move the game's last ply belongs to", () => {
    // White made the last ply of an odd-length game; the ending is the one the engine has for a decisive result.
    expect(CHESS_RULES.methods.win).toContain(RESULT_METHOD);
    expect(TOTAL % 2).toBe(1);
    expect(innerOf(html, "chess-result")).toContain(`${PLAYERS.white} won`);
    expect(innerOf(html, "chess-result")).toContain(`label:method.checkmate, move ${Math.ceil(TOTAL / 2)}`);
  });

  it("drops the winner into a four-row standings, ranked first with the engine's win printed as 1 and the loser 0", () => {
    expect(count(html, /data-testid="chess-row-\d"/g)).toBe(4);
    const row = (i: number) => ({ name: innerOf(html, `chess-row-${i}`), rank: innerOf(html, `chess-rank-${i}`), points: innerOf(html, `chess-points-${i}`) });
    expect(row(0).name).toContain(PLAYERS.white);
    expect(row(0).rank).toBe("1");
    expect(row(0).points).toBe(halfPoints(p.win));
    expect(row(0).points).toBe("1");
    expect(row(3).name).toContain(PLAYERS.black);
    expect(row(3).points).toBe(halfPoints(p.loss));
    // The other board drew: both of its players are level, on a half.
    expect([row(1).points, row(2).points]).toEqual([halfPoints(p.draw), halfPoints(p.draw)]);
    expect(halfPoints(p.draw)).toBe("½");
    expect(tagOf(html, "chess-row-0")).toContain('data-mine=""');
    expect(tagOf(html, "chess-up-0"), "the winner moved up").not.toBe("");
  });

  it("says nobody typed it, and offers Replay in place of Next", () => {
    expect(innerOf(html, "chess-nobody")).toBe("label:nobody");
    expect(tagOf(html, "chess-replay")).not.toBe("");
    expect(tagOf(html, "chess-next")).toBe("");
    expect(tagOf(html, "chess-replay")).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(tagOf(html, "chess-board"), "the board is gone on the last beat").toBe("");
  });

  it("the result is on beat 4 alone (the 4 beats checked)", () => {
    const shown = STEPS.map((step) => tagOf(draw(at(step)), "chess-result") !== "");
    expect(shown).toEqual([false, false, false, true]);
  });
});

describe("the points the table shows", () => {
  it("halves the engine's half-points: a win reads 1, a draw ½, a loss 0", () => {
    const p = CHESS_RULES.points;
    expect([halfPoints(p.win), halfPoints(p.draw), halfPoints(p.loss)]).toEqual(["1", "½", "0"]);
  });

  it("halves any count the same way, so a different scoring still reads right", () => {
    expect([0, 1, 2, 3, 4].map(halfPoints)).toEqual(["0", "½", "1", "1½", "2"]);
  });
});

describe("the four locales", () => {
  const LOCALES = ["en", "es", "fr", "nl"] as const;
  const real = Object.fromEntries(
    LOCALES.map((l) => [l, JSON.parse(readFileSync(join(__dirname, "../../../../dictionaries", l, "marketing.json"), "utf8")) as Record<string, string>]),
  );

  it("each locale's demo reads its own headline, step names and buttons, with no placeholder left unfilled (4 locales x 4 beats)", () => {
    const heads = new Set<string>();
    const steps = new Set<string>();
    let checked = 0;
    for (const lang of LOCALES) {
      const l = chessDemoLabels(real[lang]!);
      heads.add(real[lang]!["sport.chess.demo.title"]!);
      steps.add(l.step1);
      for (const step of STEPS) {
        const text = textOf(renderToStaticMarkup(<ChessDemo labels={l} rules={CHESS_RULES} players={PLAYERS} game={OPERA_GAME} initial={at(step, step === 2 ? 5 : 0)} />));
        expect(text, `${lang} beat ${step}`).not.toMatch(/\{[a-zA-Z]+\}/);
        expect(text, `${lang} beat ${step}`).not.toMatch(/sport\.chess\./);
        expect(text, `${lang} beat ${step}`).toContain(l[`step${step}` as const]);
        checked++;
      }
    }
    expect(heads.size, "four different headlines").toBe(4);
    expect(steps.size, "four different first-step names").toBe(4);
    expect(checked).toBe(16);
  });
});

describe("chessDemoLabels", () => {
  it("reads every key of the list from sport.chess.demo.*, once each, and none is empty", () => {
    expect(CHESS_DEMO_LABEL_KEYS.length).toBeGreaterThan(0);
    expect(new Set(CHESS_DEMO_LABEL_KEYS).size).toBe(CHESS_DEMO_LABEL_KEYS.length);
    expect(Object.keys(labels).sort()).toEqual([...CHESS_DEMO_LABEL_KEYS].sort());
    for (const k of CHESS_DEMO_LABEL_KEYS) expect(labels[k], k).toBe(dict[`sport.chess.demo.${k}`]);
  });

  it("has a name for every piece and an ending label for the way the demo's game ends", () => {
    for (const piece of ["k", "q", "r", "b", "n", "p"]) expect(CHESS_DEMO_LABEL_KEYS as readonly string[], piece).toContain(`piece.${piece}`);
    expect(CHESS_DEMO_LABEL_KEYS as readonly string[]).toContain(`method.${RESULT_METHOD}`);
  });

  it("every key in the list is one the island actually uses", () => {
    const src = readFileSync(join(__dirname, "..", "chess-demo.tsx"), "utf8");
    let used = 0;
    for (const k of CHESS_DEMO_LABEL_KEYS) {
      // the ending and piece labels, and the step names, are looked up by their prefix
      const spelled = k.startsWith("method.") ? "method." : k.startsWith("piece.") ? "piece." : /^step\d$/.test(k) ? "step" : k;
      expect(src.includes(`l.${spelled}`) || src.includes(`l["${spelled}`) || src.includes(`l[\`${spelled}`), k).toBe(true);
      used++;
    }
    expect(used).toBe(CHESS_DEMO_LABEL_KEYS.length);
  });
});

describe("the island stays light", () => {
  // The engine is hundreds of kilobytes, and so is chess.js; the page reads both on the server and hands the island plain
  // data. A value import of chess-rules or chess-demo-game, or any import of @seazn/engine or chess.js, would put them in the
  // browser bundle. `import type` is erased and is fine.
  const importsOf = (file: string) => {
    const src = readFileSync(join(__dirname, "..", file), "utf8");
    return [...src.matchAll(/^import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)].map((m) => ({ type: !!m[1], from: m[3]! }));
  };

  it.each(["chess-demo.tsx", "chess-demo-labels.ts"])("%s imports neither the engine nor chess.js, and the server modules only as types", (file) => {
    const imports = importsOf(file);
    expect(imports.length, `the scan found no imports in ${file}`).toBeGreaterThan(0);
    for (const i of imports) {
      expect(i.from, file).not.toMatch(/^@seazn\/engine|^chess\.js/);
      if (/chess-rules|chess-demo-game/.test(i.from)) expect(i.type, `${file} imports ${i.from} as a value`).toBe(true);
    }
  });

  it("the product's board is reached by one lazy, client-only import (chessground itself stays behind the licence loader: licence-isolation.test.ts scans this file too)", () => {
    const src = readFileSync(join(__dirname, "..", "chess-demo.tsx"), "utf8");
    expect(src).toContain('dynamic(() => import("@/components/public-site/match-room/board"), { ssr: false })');
    expect(importsOf("chess-demo.tsx").filter((i) => /match-room\/board/.test(i.from)), "no static import of the board").toEqual([]);
  });

  it("the island does import the two server modules' types (so the scan above is looking at something)", () => {
    const froms = importsOf("chess-demo.tsx").filter((i) => /chess-rules|chess-demo-game/.test(i.from));
    expect(froms.length).toBe(2);
  });
});
