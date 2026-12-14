// The Online Chess size select's option rules (spec 2026-11-23-online-chess-credits-design.md §8.1, §8.6): which of the four sizes on sale an
// organiser may pick (256 came off sale, owner 2026-12-13), and why one is greyed. The client list mirrors the server's own refusal order (`refusalFor`, quote.ts: frozen,
// below_held, plan, rounds_above_max, rounds), so the select can never offer a size the save would refuse for a reason the client
// already knew - and never grey one the server would take.
//
// Expected values come from the spec's examples and the owner's ruling typed here (2 credits per 16 players, 4 with cameras; a package
// keeps the rate it was bought at), never from the module under test; the sweep below ALSO reads the server's `refusalFor` as the second
// authority.
// Anti-vacuity: every sweep reports how many cells it checked, and zero is a failure.
import { describe, expect, it } from "vitest";
import { ONLINE_SIZES, ONLINE_SIZES_STORED, includedRounds, packagePrice, sizeAllowedByPlan, type OnlineSize } from "@/lib/online-chess-package";
import { formatStagesFor } from "@/lib/division-builder/format-choice";
import { STAGE_TEMPLATES } from "@/lib/format-templates";
import { capacityLoweredOf, onlineSizeChoice, onlineSizeDefault, onlineSizeOptions, refundedOf, swissRoundsOf, switchOffFrozenOf, switchOffRefundOf, type OnlineSizeOption } from "@/lib/online-size-options";
import { refusalFor } from "@/server/usecases/online-package/quote";

const reasonOf = (o: readonly OnlineSizeOption[], size: OnlineSize) => o.find((x) => x.size === size)?.disabled;
/** The catalogue's credits per 16 players (owner ruling 2026-12-13): the rate every price below is typed at. */
const RATE = 2;
const base = { planCap: null, held: 0, rounds: 0, cameras: false, paid: null, creditsPer16: RATE } as const;

describe("onlineSizeOptions: the four sizes on sale, each with its rounds and price", () => {
  it("lists every size on sale once, in order, with the rounds it includes and its typed price at the catalogue rate", () => {
    const withoutCameras = onlineSizeOptions(base);
    const withCameras = onlineSizeOptions({ ...base, cameras: true });
    expect(withoutCameras.map((o) => o.size)).toEqual([16, 32, 64, 128]); // 256 is off sale
    expect(withoutCameras.map((o) => o.rounds)).toEqual([6, 7, 8, 9]); // P1: log2(size) + 2
    expect(withoutCameras.map((o) => o.price)).toEqual([2, 4, 8, 16]); // 2 credits per 16 players
    expect(withCameras.map((o) => o.price)).toEqual([4, 8, 16, 32]); // 4 with cameras
    expect(withoutCameras.every((o) => o.disabled === null && o.diff === null)).toBe(true);
    for (const o of withoutCameras) {
      expect(o.rounds).toBe(includedRounds(o.size));
      expect(o.price).toBe(packagePrice(o.size, false, RATE));
    }
  });

  it("the price follows the rate it is handed: a different catalogue rate, a different price at every size", () => {
    expect(onlineSizeOptions({ ...base, creditsPer16: 3 }).map((o) => o.price)).toEqual([3, 6, 12, 24]);
    expect(onlineSizeOptions({ ...base, creditsPer16: 3, cameras: true }).map((o) => o.price)).toEqual([6, 12, 24, 48]);
  });

  it("a size above the plan's cap is disabled with the plan reason; a size pack's 96 still reaches 128 (P17)", () => {
    expect(onlineSizeOptions({ ...base, planCap: 32 }).map((o) => o.disabled)).toEqual([null, null, "plan", "plan"]);
    expect(onlineSizeOptions({ ...base, planCap: 96 }).map((o) => o.disabled)).toEqual([null, null, null, null]);
    expect(onlineSizeOptions({ ...base, planCap: 64 }).map((o) => o.disabled)).toEqual([null, null, null, "plan"]);
    expect(onlineSizeOptions({ ...base, planCap: 256 }).map((o) => o.disabled)).toEqual([null, null, null, null]);
  });

  it("a size below the places already held is disabled with the held reason (a full 32 keeps 32)", () => {
    expect(onlineSizeOptions({ ...base, held: 40 }).map((o) => o.disabled)).toEqual(["held", "held", null, null]);
    expect(onlineSizeOptions({ ...base, held: 32 }).map((o) => o.disabled)).toEqual(["held", null, null, null]);
    expect(onlineSizeOptions({ ...base, held: 33 }).map((o) => o.disabled)).toEqual(["held", "held", null, null]);
    // More places than the largest size on sale: every size says held.
    expect(onlineSizeOptions({ ...base, held: 129 }).map((o) => o.disabled)).toEqual(["held", "held", "held", "held"]);
  });

  it("a size that includes fewer Swiss rounds than the division counts is disabled with the rounds reason", () => {
    expect(onlineSizeOptions({ ...base, rounds: 8 }).map((o) => o.disabled)).toEqual(["rounds", "rounds", null, null]);
    expect(onlineSizeOptions({ ...base, rounds: 6 }).map((o) => o.disabled)).toEqual([null, null, null, null]);
    // More than any size on sale includes (128's 9): every size says rounds.
    expect(onlineSizeOptions({ ...base, rounds: 10 }).map((o) => o.disabled)).toEqual(["rounds", "rounds", "rounds", "rounds"]);
    expect(onlineSizeOptions({ ...base, rounds: 11 }).map((o) => o.disabled)).toEqual(["rounds", "rounds", "rounds", "rounds"]);
  });

  it("when two reasons hold, the server's order wins: held, then plan, then rounds", () => {
    // 16: held 40 AND plan cap 8 AND 9 rounds - the answer is the first the server would give.
    expect(reasonOf(onlineSizeOptions({ ...base, held: 40, planCap: 8, rounds: 9 }), 16)).toBe("held");
    // 64 includes 8 rounds, so 9 rounds are too many for it too - but the plan reason comes before the rounds one.
    expect(reasonOf(onlineSizeOptions({ ...base, held: 0, planCap: 16, rounds: 9 }), 64)).toBe("plan");
    // Without the plan limit the same size says rounds, and the first size that covers 9 rounds says nothing.
    expect(reasonOf(onlineSizeOptions({ ...base, held: 0, planCap: 256, rounds: 9 }), 64)).toBe("rounds");
    expect(reasonOf(onlineSizeOptions({ ...base, held: 0, planCap: 256, rounds: 9 }), 128)).toBeNull();
  });

  it("a PAID row labels every size with its difference to what was paid; its own size is 0 (P13, P19)", () => {
    // Paid at 32 without cameras at today's rate (4 credits): 64 is +4, 16 is -2, 32 itself 0.
    const o = onlineSizeOptions({ ...base, paid: { size: 32, camerasPaid: false, creditsPer16: RATE } });
    expect(o.map((x) => x.diff)).toEqual([-2, 0, 4, 12]);
    // Paid with cameras at 32 (8): the price never drops below what was paid for cameras (P19), so the cameras flag follows the row.
    const withCameras = onlineSizeOptions({ ...base, cameras: true, paid: { size: 32, camerasPaid: true, creditsPer16: RATE } });
    expect(withCameras.map((x) => x.diff)).toEqual([-4, 0, 8, 24]);
    // A paid camera is never lowered (P19): even when the division's own camera switch has been turned off since, the sizes are priced
    // WITH the camera, so the shown prices and differences match what the server's quote asks.
    const switchedOff = onlineSizeOptions({ ...base, cameras: false, paid: { size: 32, camerasPaid: true, creditsPer16: RATE } });
    expect(switchedOff.map((x) => x.diff)).toEqual([-4, 0, 8, 24]);
    expect(switchedOff.map((x) => x.price)).toEqual(withCameras.map((x) => x.price));
  });

  it("a package bought at the OLD rate shows what it paid at its own size, and every other size at today's rate (a package keeps its rate)", () => {
    // 32 without cameras bought at 1 credit per 16 players: 2 credits. Its own option is 2, not today's 4; the others are today's.
    const o = onlineSizeOptions({ ...base, paid: { size: 32, camerasPaid: false, creditsPer16: 1 } });
    expect(o.map((x) => x.price)).toEqual([2, 2, 8, 16]);
    // 32 down to 16 refunds nothing (16 now costs the 2 it paid), 64 owes 6 and 128 owes 14: the receipt's own differences.
    expect(o.map((x) => x.diff)).toEqual([0, 0, 6, 14]);
    // 16 bought at the old rate (1 credit) resized to 32 owes today's 4 less the 1 paid.
    const small = onlineSizeOptions({ ...base, paid: { size: 16, camerasPaid: false, creditsPer16: 1 } });
    expect(small.map((x) => x.price)).toEqual([1, 4, 8, 16]);
    expect(small.map((x) => x.diff)).toEqual([0, 3, 7, 15]);
  });

  it("asking the old-rate package's own size with the OTHER camera answer is a change, priced at today's rate", () => {
    // 32 bought without cameras at rate 1 (2 credits); the division now has cameras: 32 with cameras is today's 8, less the 2 paid.
    const o = onlineSizeOptions({ ...base, cameras: true, paid: { size: 32, camerasPaid: false, creditsPer16: 1 } });
    expect(o.find((x) => x.size === 32)).toMatchObject({ price: 8, diff: 6 });
  });

  it("an unpaid row has no difference to show", () => {
    expect(onlineSizeOptions({ ...base, cameras: true }).every((o) => o.diff === null)).toBe(true);
  });

  it("sweep: every (held, rounds, plan cap) cell agrees with the server's refusal order, size by size", () => {
    const helds = [0, 1, 16, 17, 32, 33, 64, 65, 128, 129, 256];
    const roundsList = [0, 1, 6, 7, 8, 9, 10, 11, 15];
    const caps = [null, 8, 16, 32, 48, 64, 96, 128, 256];
    const SERVER_TO_CLIENT = { below_held: "held", plan: "plan", rounds: "rounds", rounds_above_max: "rounds" } as const;
    let checked = 0;
    for (const held of helds) {
      for (const rounds of roundsList) {
        for (const planCap of caps) {
          const options = onlineSizeOptions({ ...base, held, rounds, planCap });
          expect(options).toHaveLength(ONLINE_SIZES.length);
          for (const o of options) {
            const server = refusalFor(o.size, { cameras: false, rounds, held, planCap }, false);
            const expected = server === null ? null : SERVER_TO_CLIENT[server as keyof typeof SERVER_TO_CLIENT];
            expect(o.disabled, `size ${o.size}, held ${held}, rounds ${rounds}, plan cap ${planCap}`).toBe(expected);
            checked += 1;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: every cell was compared with the server").toBe(helds.length * roundsList.length * caps.length * ONLINE_SIZES.length);
    expect(checked, "11 held x 9 rounds x 9 caps x the 4 sizes on sale").toBe(3564);
  });

  it("the plan rule is the leaf's own: sizeAllowedByPlan, not a copy", () => {
    for (const cap of [null, 8, 16, 32, 48, 64, 96, 128, 256]) {
      for (const o of onlineSizeOptions({ ...base, planCap: cap })) expect(o.disabled === "plan").toBe(!sizeAllowedByPlan(o.size, cap));
    }
  });
});

describe("onlineSizeDefault: the size an unpicked select opens on", () => {
  it("is the smallest size that holds the places AND covers the rounds (the builder opens on 16 for a 4-round Swiss)", () => {
    expect(onlineSizeDefault({ held: 0, rounds: 0 })).toBe(16);
    expect(onlineSizeDefault({ held: 0, rounds: 4 })).toBe(16);
    expect(onlineSizeDefault({ held: 0, rounds: 6 })).toBe(16);
    expect(onlineSizeDefault({ held: 0, rounds: 7 })).toBe(32);
    expect(onlineSizeDefault({ held: 0, rounds: 9 })).toBe(128);
    expect(onlineSizeDefault({ held: 17, rounds: 0 })).toBe(32);
    expect(onlineSizeDefault({ held: 17, rounds: 9 })).toBe(128);
    expect(onlineSizeDefault({ held: 128, rounds: 6 })).toBe(128);
  });

  it("is null when no size on sale can hold or cover them (above 9 rounds, or above 128 places: 256 is off sale)", () => {
    expect(onlineSizeDefault({ held: 0, rounds: 10 })).toBeNull();
    expect(onlineSizeDefault({ held: 0, rounds: 11 })).toBeNull();
    expect(onlineSizeDefault({ held: 129, rounds: 0 })).toBeNull();
    expect(onlineSizeDefault({ held: 200, rounds: 6 })).toBeNull();
    expect(onlineSizeDefault({ held: 257, rounds: 0 })).toBeNull();
  });

  it("never lands on a size the options list disables for places or rounds", () => {
    let checked = 0;
    for (const held of [0, 5, 16, 17, 40, 128]) {
      for (const rounds of [0, 3, 6, 7, 9]) {
        const size = onlineSizeDefault({ held, rounds });
        expect(size, `held ${held}, rounds ${rounds}`).not.toBeNull();
        expect(reasonOf(onlineSizeOptions({ ...base, held, rounds }), size!), `held ${held}, rounds ${rounds}`).toBeNull();
        checked += 1;
      }
    }
    expect(checked).toBe(30);
  });
});

describe("swissRoundsOf: the rounds a draft's stages declare (P15)", () => {
  it("sums config.rounds over Swiss stages only; knockout, play-off and ladder count nothing", () => {
    expect(
      swissRoundsOf([
        { kind: "swiss", config: { rounds: 5 } },
        { kind: "knockout", config: { rounds: 9 } },
        { kind: "swiss", config: { rounds: 3 } },
        { kind: "page_playoff", config: {} },
      ]),
    ).toBe(8);
    expect(swissRoundsOf([])).toBe(0);
  });

  it("a Swiss stage with no usable round count counts 0 (never read as 1)", () => {
    expect(swissRoundsOf([{ kind: "swiss", config: {} }])).toBe(0);
    expect(swissRoundsOf([{ kind: "swiss", config: { rounds: 0 } }])).toBe(0);
    expect(swissRoundsOf([{ kind: "swiss", config: { rounds: 2.5 } }])).toBe(0);
    expect(swissRoundsOf([{ kind: "swiss", config: { rounds: "4" } }])).toBe(0);
    expect(swissRoundsOf([{ kind: "swiss", config: null }])).toBe(0);
  });
});

describe("swissRoundsOf over the stages the builder REALLY sends (the producer seam)", () => {
  // The builder counts what `formatStagesFor` produces, the very drafts Create posts: a fixture of `{kind, config.rounds}` would prove the
  // fixture. (`template.build` alone is NOT the producer: it leaves a Swiss at its own default; the rounds knob is stamped after.)
  // Each template is built at a rounds knob no default shares (7), so a reader that took a default or read the wrong field fails.
  it("counts the rounds knob for every template that holds a Swiss stage, and none for the rest (sweep)", () => {
    let withSwiss = 0;
    let without = 0;
    for (const t of STAGE_TEMPLATES) {
      const stages = formatStagesFor(t.key, { qualified: 4, swissRounds: 7, poolCount: 2, legs: 1, standingsCarry: "none", thirdPlace: "shared", bracketReset: true });
      const swissStages = stages.filter((s) => s.kind === "swiss").length;
      expect(swissRoundsOf(stages), t.key).toBe(swissStages * 7);
      if (swissStages > 0) withSwiss += 1;
      else without += 1;
    }
    expect(withSwiss).toBeGreaterThan(0); // anti-vacuity: some template is Swiss...
    expect(without).toBeGreaterThan(0); // ...and some is not
    expect(withSwiss + without).toBe(STAGE_TEMPLATES.length);
  });
});

describe("onlineSizeChoice: the size the select shows", () => {
  const facts = { ...base, locked: null } as const;

  it("untouched, it follows the places and rounds: the smallest size that holds both", () => {
    expect(onlineSizeChoice({ ...facts, picked: null, held: 0, rounds: 5 })).toBe(16);
    expect(onlineSizeChoice({ ...facts, picked: null, held: 0, rounds: 7 })).toBe(32);
    expect(onlineSizeChoice({ ...facts, picked: null, held: 33, rounds: 0 })).toBe(64);
    expect(onlineSizeChoice({ ...facts, picked: null, held: 17, rounds: 9 })).toBe(128);
  });

  it("a pick that still fits stands, however far over the default it is", () => {
    expect(onlineSizeChoice({ ...facts, picked: 128, held: 0, rounds: 5 })).toBe(128);
    expect(onlineSizeChoice({ ...facts, picked: 16, held: 0, rounds: 6 })).toBe(16);
  });

  it("a pick the rounds, the held places or the plan have since closed is dropped for the default", () => {
    expect(onlineSizeChoice({ ...facts, picked: 16, held: 0, rounds: 8 })).toBe(64); // 16 includes 6 rounds
    expect(onlineSizeChoice({ ...facts, picked: 32, held: 40, rounds: 0 })).toBe(64); // 32 is under the 40 held
    expect(onlineSizeChoice({ ...facts, picked: 128, planCap: 64, held: 0, rounds: 5 })).toBe(16); // over the plan
    expect(onlineSizeChoice({ ...facts, picked: 256, held: 0, rounds: 5 })).toBe(16); // 256 is off sale: not an option to keep
  });

  it("no size holds the places and the rounds: nothing is chosen for the organiser", () => {
    expect(onlineSizeChoice({ ...facts, picked: null, held: 0, rounds: 11 })).toBeNull();
    expect(onlineSizeChoice({ ...facts, picked: 64, held: 0, rounds: 11 })).toBeNull();
    expect(onlineSizeChoice({ ...facts, picked: null, held: 257, rounds: 0 })).toBeNull();
    expect(onlineSizeChoice({ ...facts, picked: null, held: 129, rounds: 0 }), "256 is off sale: 129 places have no size").toBeNull();
    expect(onlineSizeChoice({ ...facts, picked: null, held: 0, rounds: 10 }), "10 rounds had 256: now no size").toBeNull();
  });

  it("a locked package (paid or frozen) is its own size, whatever the facts say now", () => {
    expect(onlineSizeChoice({ ...facts, locked: 32, picked: 128, held: 0, rounds: 5 })).toBe(32);
    expect(onlineSizeChoice({ ...facts, locked: 32, picked: null, held: 100, rounds: 11 })).toBe(32);
  });

  it("the choice is never a greyed size, or null (sweep over held x rounds x plan cap x pick)", () => {
    let checked = 0;
    for (const held of [0, 17, 64, 129]) {
      for (const rounds of [0, 6, 8, 10, 11]) {
        for (const planCap of [null, 32, 100, 256]) {
          for (const picked of [null, ...ONLINE_SIZES]) {
            const size = onlineSizeChoice({ ...facts, held, rounds, planCap, picked });
            checked += 1;
            if (size === null) continue;
            const disabled = reasonOf(onlineSizeOptions({ ...base, held, rounds, planCap }), size);
            // The default ignores the plan (an over-plan default is the save's own 402), so only held and rounds are held to it.
            expect(disabled === null || disabled === "plan", `held ${held} rounds ${rounds} cap ${planCap} picked ${picked}`).toBe(true);
          }
        }
      }
    }
    expect(checked).toBe(4 * 5 * 4 * 5);
  });
});

describe("capacityLoweredOf: what a save says it did to the registration capacity (plan Task 11 item 3)", () => {
  it("reads PATCH /divisions' `online.capacityLoweredTo`", () => {
    expect(capacityLoweredOf({ id: "d", online: { capacityLoweredTo: 32, refunded: null } })).toBe(32);
    expect(capacityLoweredOf({ online: { capacityLoweredTo: 16 } })).toBe(16);
  });

  it("is null for every answer that lowered nothing, or that is not the shape (the empty cases)", () => {
    const none: unknown[] = [
      null, undefined, "x", 7, [], {}, { online: null }, { online: {} }, { online: { capacityLoweredTo: null } },
      { online: { capacityLoweredTo: 0 } }, { online: { capacityLoweredTo: -16 } }, { online: { capacityLoweredTo: 2.5 } },
      { online: { capacityLoweredTo: "32" } }, { online: "32" },
    ];
    for (const r of none) expect(capacityLoweredOf(r), JSON.stringify(r)).toBeNull();
    expect(none.length).toBeGreaterThan(10);
  });
});

describe("switchOffRefundOf: when switching Online play off refunds a paid package (T11 fix round 1, the review's gap)", () => {
  const paid = (size: OnlineSize, camerasPaid = false, creditsPer16 = RATE) => ({ size, paid: { size, camerasPaid, creditsPer16 }, frozen: false });
  const unpaid = (size: OnlineSize) => ({ size, paid: null, frozen: false });
  const frozen = (size: OnlineSize) => ({ size, paid: { size, camerasPaid: false, creditsPer16: RATE }, frozen: true });

  it("a division that plays online, switched off, holding a PAID unfrozen package: the refund, naming the size and what was paid (the typed price at the package's own rate, camera included)", () => {
    expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: paid(64) })).toEqual({ size: 64, price: 8 });
    expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: paid(64, true) })).toEqual({ size: 64, price: 16 });
    // a package bought at the old rate gives back what it paid, not today's price
    expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: paid(64, false, 1) })).toEqual({ size: 64, price: 4 });
    expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: paid(64, true, 1) })).toEqual({ size: 64, price: 8 });
  });

  it("every other case asks nothing (the empty cases first): unpaid, frozen, no package, still online, was never online", () => {
    const cases: [string, Parameters<typeof switchOffRefundOf>[0]][] = [
      ["unpaid", { storedOnline: true, onlinePlay: "off", stored: unpaid(32) }],
      ["frozen: the server's call, nothing is refunded", { storedOnline: true, onlinePlay: "off", stored: frozen(32) }],
      ["no live package row", { storedOnline: true, onlinePlay: "off", stored: null }],
      ["still online", { storedOnline: true, onlinePlay: "lichess", stored: paid(32) }],
      ["was not online (a stale row)", { storedOnline: false, onlinePlay: "off", stored: paid(32) }],
    ];
    for (const [label, a] of cases) expect(switchOffRefundOf(a), label).toBeNull();
    expect(cases.length, "anti-vacuity").toBe(5);
  });

  it("every size a package can hold (256 included: bought while it was on sale), paid, names its own size and its typed price", () => {
    const TYPED: Record<number, number> = { 16: 2, 32: 4, 64: 8, 128: 16, 256: 32 };
    let checked = 0;
    for (const size of ONLINE_SIZES_STORED) {
      expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: paid(size) })).toEqual({ size, price: TYPED[size] });
      checked += 1;
    }
    expect(checked).toBe(5);
  });
});

describe("switchOffFrozenOf: switching Online play off a package whose round 1 has opened says the event is running and nothing comes back (spec 8.7, owner ruling 6)", () => {
  const frozenPaid = { size: 32 as const, paid: { size: 32 as const, camerasPaid: false, creditsPer16: RATE }, frozen: true };
  const frozenUnpaid = { size: 64 as const, paid: null, frozen: true }; // grandfathered: round 1 opened before the credits wave
  it("is true for a frozen package, paid or not, on a division that plays online and is being switched off", () => {
    expect(switchOffFrozenOf({ storedOnline: true, onlinePlay: "off", stored: frozenPaid })).toBe(true);
    expect(switchOffFrozenOf({ storedOnline: true, onlinePlay: "off", stored: frozenUnpaid })).toBe(true);
  });
  it("is false for everything else (the empty cases): unfrozen paid or unpaid, no row, still online, never online", () => {
    const cases: [string, Parameters<typeof switchOffFrozenOf>[0]][] = [
      ["unpaid, unfrozen", { storedOnline: true, onlinePlay: "off", stored: { size: 16, paid: null, frozen: false } }],
      ["paid, unfrozen (the refund's own question)", { storedOnline: true, onlinePlay: "off", stored: { size: 16, paid: { size: 16, camerasPaid: false, creditsPer16: RATE }, frozen: false } }],
      ["no live row", { storedOnline: true, onlinePlay: "off", stored: null }],
      ["frozen but staying online (the ordinary rules save)", { storedOnline: true, onlinePlay: "lichess", stored: frozenPaid }],
      ["frozen row of a division that was not online (a stale row)", { storedOnline: false, onlinePlay: "off", stored: frozenPaid }],
    ];
    for (const [label, a] of cases) expect(switchOffFrozenOf(a), label).toBe(false);
    expect(cases.length, "anti-vacuity").toBe(5);
  });
  it("is never true together with the refund question: a package is asked about ONE of them (sweep over the paid x frozen table)", () => {
    let checked = 0;
    for (const paid of [null, { size: 32 as const, camerasPaid: false }]) {
      for (const frozen of [false, true]) {
        const a = { storedOnline: true, onlinePlay: "off" as const, stored: { size: 32 as const, paid: paid === null ? null : { size: paid.size, camerasPaid: paid.camerasPaid, creditsPer16: RATE }, frozen } };
        expect(switchOffFrozenOf(a) && switchOffRefundOf(a) !== null, `paid=${paid !== null} frozen=${frozen}`).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(4);
  });
});

describe("refundedOf: what a save says its switch-off refund gave back and gave up (PATCH /divisions `online.refunded`)", () => {
  it("returned is every bucket that got credits back; forfeited is what had expired (never added into returned)", () => {
    expect(refundedOf({ online: { capacityLoweredTo: null, refunded: { pack: 3, pass: 2, monthly: 1, forfeited: 2, passEnded: 1 } } })).toEqual({ returned: 6, forfeited: 2 });
    expect(refundedOf({ online: { refunded: { pack: 0, pass: 0, monthly: 5, forfeited: 0, passEnded: 0 } } })).toEqual({ returned: 5, forfeited: 0 });
    expect(refundedOf({ online: { refunded: { pack: 2, pass: 0, monthly: 0, forfeited: 0, passEnded: 0 } } })).toEqual({ returned: 2, forfeited: 0 });
    expect(refundedOf({ online: { refunded: { pack: 0, pass: 0, monthly: 0, forfeited: 3, passEnded: 0 } } }), "only forfeited: still worth saying").toEqual({ returned: 0, forfeited: 3 });
  });

  it("nothing to say: no field, null, all zeros (an unpaid or frozen switch-off), or a malformed answer", () => {
    const quiet: unknown[] = [
      undefined, null, {}, { online: null }, { online: {} }, { online: { refunded: null } },
      { online: { refunded: { pack: 0, pass: 0, monthly: 0, forfeited: 0, passEnded: 0 } } },
      { online: { refunded: { pack: -1, pass: 0, monthly: 0, forfeited: 0, passEnded: 0 } } },
      { online: { refunded: { pack: 1.5, pass: 0, monthly: 0, forfeited: 0, passEnded: 0 } } },
      { online: { refunded: { pack: "3", pass: 0, monthly: 0, forfeited: 0, passEnded: 0 } } },
      { online: { refunded: { pack: 1 } } },
      { online: { refunded: { pack: 2, pass: -1, monthly: 0, forfeited: 0 } } },
    ];
    for (const saved of quiet) expect(refundedOf(saved), JSON.stringify(saved)).toBeNull();
    expect(quiet.length, "anti-vacuity").toBe(12);
  });
});
