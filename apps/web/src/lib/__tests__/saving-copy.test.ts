// G4 final review m2 + m8: two small facts about the saving lines, in every locale.
//
//  - `net.savingFailed` is what the console says after a write failed through its retries. That failure is a server blip (503) as
//    often as a dead network, so it must not send the organiser to fix a connection that may not be broken (the pad change of the same
//    branch exists to stop exactly that: "Offline sends the scorer to fix a connection that is not broken").
//  - `net.savingSlow` (the page's toast, common.json) and `scorepad.queue.slow` (the pad's chip, ui.json) are ONE sentence: a locale
//    that spells it two ways says "slow" differently on two screens of the same match.
import { describe, expect, it } from "vitest";
import enCommon from "@/dictionaries/en/common.json";
import esCommon from "@/dictionaries/es/common.json";
import frCommon from "@/dictionaries/fr/common.json";
import nlCommon from "@/dictionaries/nl/common.json";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const LOCALES = [
  { name: "en", ui: en as Record<string, string>, common: enCommon as Record<string, string>, connection: /connection/i },
  { name: "es", ui: es as Record<string, string>, common: esCommon as Record<string, string>, connection: /conexi[oó]n/i },
  { name: "fr", ui: fr as Record<string, string>, common: frCommon as Record<string, string>, connection: /connexion/i },
  { name: "nl", ui: nl as Record<string, string>, common: nlCommon as Record<string, string>, connection: /verbinding/i },
];

describe("the saving lines", () => {
  it("net.savingFailed does not blame the connection, in any locale", () => {
    let checked = 0;
    for (const l of LOCALES) {
      const line = l.ui["net.savingFailed"];
      expect(line, `${l.name}: the key exists`).toBeTruthy();
      expect(line, `${l.name}: names no connection`).not.toMatch(l.connection);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every locale was checked").toBe(4);
  });

  it("the toast and the pad chip are the same sentence, in every locale", () => {
    let checked = 0;
    for (const l of LOCALES) {
      expect(l.common["net.savingSlow"], `${l.name}: common.net.savingSlow`).toBeTruthy();
      expect(l.common["net.savingSlow"], `${l.name}: the toast reads like the chip`).toBe(l.ui["scorepad.queue.slow"]);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every locale was checked").toBe(4);
  });
});
