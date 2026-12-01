// PR 1 whole-branch review M4: the writer's break-size table was resolved at MODULE SCOPE, so an engine bump that declared one
// break kind with two sizes threw at import and took down every route and report that merely imports `server/sponsors/airings`.
// It is resolved on first use now: the module imports, and the call that needs the table fails with the guard's named error.
// No database: the engine's registry is the real one with ONE extra declaration, derived from the engine's own first kind.
import { beforeEach, describe, expect, it, vi } from "vitest";

const bad = vi.hoisted(() => ({ on: true, kind: "", declared: "" }));

vi.mock("@seazn/engine/sports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@seazn/engine/sports")>();
  const modules = actual.builtinModules;
  // The engine's own first MAJOR kind (so its answer, "major", differs from the minor an undeclared kind gets) and the module declaring it.
  const host = modules.find((m) => (m.naturalBreaks?.kinds ?? []).some((k) => k.size === "major"))!;
  const first = host.naturalBreaks!.kinds.find((k) => k.size === "major")!;
  bad.kind = first.kind;
  bad.declared = first.size;
  // The same kind declared again with the OTHER size, in the module that already declares it.
  const broken = { ...host, naturalBreaks: { ...host.naturalBreaks!, kinds: [...host.naturalBreaks!.kinds, { kind: first.kind, size: "minor" as const }] } };
  // A getter: a mock's factory result outlives `vi.resetModules`, so the switch is read at each access, not once.
  return { ...actual, get builtinModules() { return bad.on ? modules.map((m) => (m === host ? broken : m)) : modules; } };
});

beforeEach(() => {
  vi.resetModules();
  bad.on = true;
});

describe("airings.ts resolves its break-size table on first use, not at import", () => {
  it("a kind declared with two sizes: the module still imports, and the call that needs the table throws the guard's named error, every time", async () => {
    const mod = await import("../airings");
    expect(bad.kind, "premise: the engine declares a break kind to break").not.toBe("");
    expect(() => mod.airingBreakSize(bad.kind), "the first call").toThrow(new RegExp(`${bad.kind} is declared both`));
    expect(() => mod.airingBreakSize("another_kind"), "any kind: the table is what is needed, not this kind").toThrow(/is declared both/);
    expect(() => mod.airingBreakSize(bad.kind), "a failed resolution is not kept as an answer").toThrow(/is declared both/);
  });

  it("the positive pair: with a consistent registry the same module answers, and the answer is the engine's own declared size", async () => {
    bad.on = false;
    const mod = await import("../airings");
    expect(bad.declared, "premise: the kind is one the engine declares major").toBe("major");
    expect(mod.airingBreakSize(bad.kind), "the declared size of the kind the other test breaks").toBe("major");
    expect(mod.airingBreakSize("a_kind_no_sport_declares"), "an undeclared kind is minor").toBe("minor");
    expect(mod.airingBreakSize(null), "a scene's null is minor").toBe("minor");
  });
});
