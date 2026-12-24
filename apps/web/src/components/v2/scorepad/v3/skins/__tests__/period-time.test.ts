// Time within the periods, for both hockeys: how long each period is, what a card has left over a whistle, and what the face
// reads. The engine keeps its own table of lengths private, so the lengths are held to what it DOES with them: a card shown
// thirty seconds before the end of a period runs out ninety seconds into the next one only if both agree where the end is.
// Every other number here is from the rulebook or worked out by hand, never asked of the code.
import { describe, expect, it } from "vitest";
import type { AnySportModule } from "@seazn/engine/sport";
import type { GameTimeShape } from "@/lib/period-clock";
import { nominalSecondsOf, periodLengthMayDiffer } from "@/server/overlay/project";
import { PERIOD_MODULES, foldPeriod, hockey, icehockey, nextAdvanceOf, shippedVariantCfgs, type Spec } from "../../__tests__/_period-fold";
import { faceSeconds, periodLengths, timeLeft } from "../period-time";

const orderOf = (module: AnySportModule, cfg: unknown): readonly string[] => module.playPhases!(cfg as never);
const lengthsOf = (module: AnySportModule, cfg: unknown) => periodLengths(cfg, orderOf(module, cfg));
/** The phases a match clock runs in: neither the time before the start nor the shoot-out has one. */
const timedOf = (order: readonly string[]) => order.filter((phase) => phase !== "pre" && phase !== "SHOOTOUT");
const parsed = (module: AnySportModule, overrides: Record<string, unknown>): unknown => module.configSchema.parse(overrides);

interface Case {
  readonly name: string;
  readonly module: AnySportModule;
  readonly cfg: unknown;
  /** Each period's length by the rulebook or by the config above it, in seconds. Typed, not computed. */
  readonly seconds: Readonly<Record<string, number>>;
}

const FIELD = hockey as AnySportModule;
const ICE = icehockey as AnySportModule;

/** FIH Rules of Hockey: four quarters of 15 minutes. IIHF: three periods of 20, and 5 minutes of overtime in a league. */
const SHIPPED_SECONDS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "hockey fih-outdoor": { Q1: 900, Q2: 900, Q3: 900, Q4: 900 },
  "hockey fih-shootout": { Q1: 900, Q2: 900, Q3: 900, Q4: 900 },
  "hockey youth": { Q1: 600, Q2: 600, Q3: 600, Q4: 600 },
  "icehockey iihf": { P1: 1200, P2: 1200, P3: 1200, OT: 300 },
  "icehockey recreational": { P1: 1200, P2: 1200, P3: 1200 },
};

const SHIPPED: readonly Case[] = PERIOD_MODULES.flatMap(({ key, module }) =>
  shippedVariantCfgs(module).map(({ variant, cfg }) => ({ name: `${key} ${variant}`, module, cfg, seconds: SHIPPED_SECONDS[`${key} ${variant}`]! })),
);

const FOUR = { periods: { count: 4, minutes: 15 } };
const CONFIGURED: readonly Case[] = [
  // Two overtime periods, so the engine carries out of the first of them and shows its length too.
  {
    name: "icehockey, overtime 2 x 10 minutes",
    module: ICE,
    cfg: parsed(ICE, { overtime: { kind: "periods", count: 2, minutes: 10 } }),
    seconds: { P1: 1200, P2: 1200, P3: 1200, OT1: 600, OT2: 600 },
  },
  {
    name: "icehockey, one overtime of 10 minutes",
    module: ICE,
    cfg: parsed(ICE, { overtime: { kind: "sudden_death", minutes: 10, skaters: 3 } }),
    seconds: { P1: 1200, P2: 1200, P3: 1200, OT: 600 },
  },
  {
    name: "hockey, one longer quarter",
    module: FIELD,
    cfg: parsed(FIELD, { ...FOUR, periodSeconds: { Q2: 1080 } }),
    seconds: { Q1: 900, Q2: 1080, Q3: 900, Q4: 900 },
  },
  // One length for the whole group says nothing the minutes do not say, so the minutes win.
  {
    name: "hockey, periodSeconds with one length for all",
    module: FIELD,
    cfg: parsed(FIELD, { ...FOUR, periodSeconds: { Q1: 600, Q2: 600, Q3: 600, Q4: 600 } }),
    seconds: { Q1: 900, Q2: 900, Q3: 900, Q4: 900 },
  },
  // The two groups are judged one by one: the quarters of one length are ignored, a single overtime with its own is too.
  {
    name: "icehockey, periodSeconds for the overtime alone",
    module: ICE,
    cfg: parsed(ICE, { periodSeconds: { P1: 900, P2: 1200, P3: 1200, OT: 60 } }),
    seconds: { P1: 900, P2: 1200, P3: 1200, OT: 300 },
  },
];

describe("periodLengths", () => {
  it("has a typed length for every period of every shipped variant and of each config here, and no other", () => {
    let checked = 0;
    for (const { name, module, cfg, seconds } of [...SHIPPED, ...CONFIGURED]) {
      expect(seconds, `${name}: no lengths typed for it`).toBeDefined();
      expect(lengthsOf(module, cfg), name).toEqual(seconds);
      checked += Object.keys(seconds).length;
    }
    console.info(`[period-time] lengths typed and compared: ${checked}`);
    expect(SHIPPED.length).toBe(Object.keys(SHIPPED_SECONDS).length);
    expect(checked).toBeGreaterThan(12);
  });

  it("is the engine's own length: a two minute card at 0:30 before the end runs out 1:30 into the next period", () => {
    let checked = 0;
    for (const { name, module, cfg } of [...SHIPPED, ...CONFIGURED]) {
      const lengths = lengthsOf(module, cfg);
      const timed = timedOf(orderOf(module, cfg));
      const classKey = module === FIELD ? "green" : "minor";
      const specs: Spec[] = [["core.start"]];
      for (const [i, phase] of timed.slice(0, -1).entries()) {
        const at = { period: phase, elapsed: lengths[phase]! - 30 };
        const state = foldPeriod(module, cfg, [...specs, [`${module.key}.suspension.start`, { by: "H", class: classKey, minutes: 2, at }]]);
        expect(state.phase, `${name}: the match is in ${phase}`).toBe(phase);
        expect((state.suspensions as { expiresAt?: GameTimeShape }[])[0]!.expiresAt, `${name}, ${phase}`).toEqual({ period: timed[i + 1], elapsed: 90 });
        checked++;
        specs.push([`${module.key}.period.advance`, { to: nextAdvanceOf(module, foldPeriod(module, cfg, specs)) }]);
      }
    }
    console.info(`[period-time] period ends compared with the engine's expiresAt: ${checked}`);
    expect(checked).toBeGreaterThan(12);
  });

  it("agrees with the overlay's length wherever the overlay is sure of its own", () => {
    let checked = 0;
    let unsure = 0;
    for (const { name, module, cfg } of [...SHIPPED, ...CONFIGURED]) {
      const lengths = lengthsOf(module, cfg);
      for (const phase of timedOf(orderOf(module, cfg))) {
        if (periodLengthMayDiffer({ cfg }, phase)) {
          unsure++;
          continue;
        }
        expect(lengths[phase], `${name}, ${phase}`).toBe(nominalSecondsOf({ cfg }, phase));
        checked++;
      }
    }
    console.info(`[period-time] compared with the overlay: ${checked}, where it is not sure: ${unsure}`);
    expect(checked).toBeGreaterThan(12);
    // The longer quarter, the four of one length, the short first period and the overtime with a length of its own.
    expect(unsure).toBe(7);
  });

  it("leaves a phase without a length out: before the start, the shoot-out, and one past the periods with no overtime", () => {
    const iihf = shippedVariantCfgs(ICE).find(({ variant }) => variant === "iihf")!.cfg as Record<string, unknown>;
    expect(Object.keys(periodLengths(iihf, orderOf(ICE, iihf)))).toEqual(["P1", "P2", "P3", "OT"]);
    // An order that still names the overtime, from a match scored before the organiser took it out.
    const without = periodLengths({ ...iihf, overtime: null }, orderOf(ICE, iihf));
    expect(without).toEqual({ P1: 1200, P2: 1200, P3: 1200 });
    expect("OT" in without).toBe(false);
  });

  it("knows no length when the config does not say the periods", () => {
    for (const cfg of [undefined, null, {}, { periods: {} }, { periods: { count: 4 } }, { periods: { minutes: 15 } }]) {
      expect(periodLengths(cfg, ["pre", "Q1", "Q2", "Q3", "Q4"]), JSON.stringify(cfg)).toEqual({});
    }
  });
});

describe("timeLeft", () => {
  const QUARTERS = ["pre", "Q1", "Q2", "Q3", "Q4"];
  const QUARTER_SECONDS = { Q1: 900, Q2: 900, Q3: 900, Q4: 900 };
  const at = (period: string, elapsed: number) => ({ period, elapsed });

  it("a yellow at 14:00 of the first quarter ends at 4:00 of the second, and is counted over the whistle", () => {
    const ends = at("Q2", 240);
    const rows: readonly [GameTimeShape, number][] = [
      [at("Q1", 840), 300],
      [at("Q1", 900), 240],
      [at("Q1", 930), 240], // the clock ran over: the quarter has nothing left to give, and takes nothing back
      [at("Q2", 0), 240],
      [at("Q2", 239), 1],
      [at("Q2", 240), 0],
      [at("Q3", 0), 0],
    ];
    for (const [now, left] of rows) expect(timeLeft(ends, now, QUARTERS, QUARTER_SECONDS), `${now.period} ${now.elapsed}`).toBe(left);
    expect(rows.length).toBe(7);
  });

  // 14.1 counts playing time, and after 15:00 the last quarter has no more of it. With no period to come the engine ends such a card in the
  // last one, after its length; the penalty of a match without overtime the same.
  it("past the end of the LAST period a card stands still, as past any other", () => {
    const last: readonly [string, AnySportModule, readonly Spec[], length: number, rows: readonly (readonly [elapsed: number, left: number])[]][] = [
      [
        "a yellow at Q4 14:00",
        FIELD,
        [["core.start"], ...["Q2", "Q3", "Q4"].map((to): Spec => ["hockey.period.advance", { to }]), ["hockey.suspension.start", { by: "H", class: "yellow", at: at("Q4", 840) }]],
        900,
        [[840, 300], [899, 241], [900, 240], [901, 240], [960, 240], [1140, 240], [3000, 240]],
      ],
      [
        "a minor at 4:30 of an overtime of five",
        ICE,
        [["core.start"], ...["P2", "P3", "FT"].map((to): Spec => ["icehockey.period.advance", { to }]), ["icehockey.suspension.start", { by: "H", class: "minor", at: at("OT", 270) }]],
        300,
        [[270, 120], [300, 90], [330, 90], [390, 90]],
      ],
    ];
    let checked = 0;
    for (const [name, module, entries, length, rows] of last) {
      const cfg = parsed(module, {});
      const state = foldPeriod(module, cfg, entries);
      const ends = (state.suspensions as { expiresAt?: GameTimeShape }[])[0]!.expiresAt!;
      expect([ends.period, ends.elapsed > length], name).toEqual([state.phase, true]);
      for (const [elapsed, left] of rows) {
        expect(timeLeft(ends, at(ends.period, elapsed), orderOf(module, cfg), lengthsOf(module, cfg)), `${name}: ${elapsed}`).toBe(left);
        checked++;
      }
    }
    expect(checked).toBe(11);
  });

  it("a minor at 19:10 of the third period has 70 seconds left when overtime starts", () => {
    const order = ["pre", "P1", "P2", "P3", "OT", "SHOOTOUT"];
    const lengths = { P1: 1200, P2: 1200, P3: 1200, OT: 300 };
    const state = foldPeriod(ICE, parsed(ICE, {}), [
      ["core.start"],
      ["icehockey.period.advance", { to: "P2" }],
      ["icehockey.period.advance", { to: "P3" }],
      ["icehockey.suspension.start", { by: "H", class: "minor", at: at("P3", 1150) }],
    ]);
    const ends = (state.suspensions as { expiresAt?: GameTimeShape }[])[0]!.expiresAt;
    expect(timeLeft(ends, at("P3", 1150), order, lengths)).toBe(120);
    expect(timeLeft(ends, at("OT", 0), order, lengths)).toBe(70);
    expect(timeLeft(ends, at("SHOOTOUT", 0), order, lengths)).toBe(0);
  });

  it("counts through a whole period between the two, at that period's own length", () => {
    expect(timeLeft(at("Q3", 60), at("Q1", 840), QUARTERS, { ...QUARTER_SECONDS, Q2: 1080 })).toBe(60 + 1080 + 60);
  });

  it("before the start nothing has been served, so all of it is left", () => {
    expect(timeLeft(at("Q1", 120), at("pre", 0), QUARTERS, QUARTER_SECONDS)).toBe(120);
  });

  it("is null for no end, a phase the match does not have, and a period on the way whose length nobody knows", () => {
    const now = at("Q1", 840);
    expect(timeLeft(undefined, now, QUARTERS, QUARTER_SECONDS)).toBeNull();
    expect(timeLeft(at("P2", 240), now, QUARTERS, QUARTER_SECONDS)).toBeNull();
    expect(timeLeft(at("Q2", 240), at("P1", 0), QUARTERS, QUARTER_SECONDS)).toBeNull();
    expect(timeLeft(at("Q2", 240), now, QUARTERS, { Q2: 900 })).toBeNull();
    expect(timeLeft(at("Q3", 240), now, QUARTERS, { Q1: 900, Q3: 900 })).toBeNull();
    // The period it ends in needs no length: nothing after its end is counted.
    expect(timeLeft(at("Q2", 240), now, QUARTERS, { Q1: 900 })).toBe(300);
  });
});

describe("faceSeconds", () => {
  it("counts down from the period's length and stands at 0:00 past it", () => {
    const rows = [0, 1, 1199, 1200, 1290].map((elapsed) => faceSeconds(elapsed, 1200, "down"));
    expect(rows).toEqual([1200, 1199, 1, 0, 0]);
  });

  it("is the time played when it counts up, past the length too, and when there is no length to count down from", () => {
    expect(faceSeconds(930, 900, "up")).toBe(930);
    expect(faceSeconds(75, undefined, "down")).toBe(75);
    expect(faceSeconds(75, undefined, "up")).toBe(75);
  });
});
