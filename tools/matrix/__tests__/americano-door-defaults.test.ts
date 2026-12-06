// W7a app PR A: the browser driver's expectation of what the create door stores for an americano stage (`AMERICANO_DOOR_DEFAULTS`) is typed in
// the harness (the app module imports "@/lib/errors", which the harness's node cannot resolve), so it is pinned here against the app's own source
// and the door that applies it - never a value this test types in.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AMERICANO_DOOR_DEFAULTS } from "../lib/driver/browser-driver.ts";

const WEB = resolve(import.meta.dirname, "../../../apps/web/src");

describe("AMERICANO_DOOR_DEFAULTS", () => {
  it("equals AMERICANO_SETTINGS_DEFAULT's byeCredit and matchLength in the app's own source", () => {
    // App PR B Task 9: the reader moved verbatim to its import-free module (re-exported by americano-settings.ts).
    const src = readFileSync(resolve(WEB, "lib/americano-settings-of.ts"), "utf8");
    const m = /export const AMERICANO_SETTINGS_DEFAULT: AmericanoSettings = \{ byeCredit: "(\w+)", matchLength: "(\w+)"/.exec(src);
    expect(m, "the default literal was found in americano-settings-of.ts").not.toBeNull();
    expect({ byeCredit: m![1], matchLength: m![2] }).toEqual(AMERICANO_DOOR_DEFAULTS);
  });
  it("the create door applies those defaults to an americano stage only", () => {
    const src = readFileSync(resolve(WEB, "server/usecases/stage-defaults.ts"), "utf8");
    expect(src).toMatch(/kind === "americano"\s*\?\s*\{[^}]*byeCredit: config\.byeCredit \?\? AMERICANO_SETTINGS_DEFAULT\.byeCredit[^}]*matchLength: config\.matchLength \?\? AMERICANO_SETTINGS_DEFAULT\.matchLength/s);
  });
});
