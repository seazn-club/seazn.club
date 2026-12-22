// The top of a player's page: who they are, and what the public sees of them. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlayerHeader } from "@/components/v2/player-page/header";
import en from "@/dictionaries/en/ui.json";

const PERSON = {
  id: "p-1", full_name: "Aisha Okafor", dob: "2001-02-04", gender: "f", consent: { public_name: true, public_photo: false },
  external_ref: "RSH-0412", photo_path: null, user_id: null, claim_pending: false,
};

describe("PlayerHeader", () => {
  const facts = (person: object) => {
    const html = renderToStaticMarkup(<PlayerHeader person={{ ...PERSON, ...person } as never} storageBase="https://cdn.test" locale="en" ui={en as never} />);
    expect(html).toContain(">Aisha Okafor</h1>");
    const pairs = [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)];
    return Object.fromEntries(pairs.map(([, k, v]) => [k!.replace(/<[^>]+>/g, "").trim(), v!.replace(/<[^>]+>/g, "").trim()]));
  };

  it("says what is stored and what the public sees", () => {
    expect(facts({})).toEqual({
      "Date of birth": "4 Feb 2001", Gender: "Female", "Player ID": "RSH-0412", "Public name": "Shown", "Public photo": "Hidden", Account: "Not linked",
    });
    expect(facts({ dob: null, gender: null, external_ref: null, claim_pending: true })).toMatchObject({
      "Date of birth": "Not set", Gender: "Not set", "Player ID": "Not set", Account: "Invite pending",
    });
    expect(facts({ user_id: "u-1", claim_pending: true }).Account, "an account outranks an old invite").toBe("Claimed");
  });
});
