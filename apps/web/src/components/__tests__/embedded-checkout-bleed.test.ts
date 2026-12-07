// Every sheet that wraps Stripe's `<EmbeddedCheckout />` must run it edge to edge on a phone (`bleed` on its `<Modal>`).
// Why: at 320 the shared Modal's `p-6` left the iframe 270 px, narrower than its own layout, so the "Pay with 4242 | Change" row, the
// wallet button and the card box lost their right edge (P2 fixed that for the match-credit sheet only; the subscription, event-pass and
// AI-credit sheets kept the clipped one, found on the saved-card payment page, 2026-12-07).
//
// A source sweep, because `apps/web` vitest has no DOM and no Stripe iframe: what it can prove is that no mount is added or left
// without `bleed`. `modal-bleed.test.tsx` proves what `bleed` does to the Modal's classes, and the 320 screenshot proves the width.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sources(p);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [p] : [];
  });
}

/** The opening tag that starts at `from` (`<Modal`), up to its closing `>`: braces are tracked, because `onClose={() => x}` holds a `>`. */
function openingTag(text: string, from: number): string {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(from, i + 1);
  }
  throw new Error("unterminated <Modal> tag");
}

interface Mount {
  at: string;
  modalTag: string;
}

/** Each `<EmbeddedCheckout />` JSX mount and the NEAREST `<Modal` that encloses it (no `</Modal>` between them). */
function mounts(): Mount[] {
  const out: Mount[] = [];
  for (const file of sources(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/<EmbeddedCheckout\s*\/>/g)) {
      const before = text.slice(0, m.index);
      const open = before.lastIndexOf("<Modal");
      const at = `${path.relative(SRC, file)}:${before.split("\n").length}`;
      if (open < 0 || before.slice(open).includes("</Modal>")) {
        out.push({ at, modalTag: "(no enclosing <Modal>)" });
        continue;
      }
      out.push({ at, modalTag: openingTag(text, open) });
    }
  }
  return out;
}

describe("every sheet that mounts <EmbeddedCheckout /> carries `bleed` on its Modal (source sweep)", () => {
  it("each mount's Modal opts in to bleed", () => {
    const found = mounts();
    // Anti-vacuity: the four mounts as of 2026-12-07 (billing-actions, buy-credits, pass-upgrade, stream-checkout-modal). A new mount
    // raises this and must carry `bleed`; a removed one lowers it in the same change. Zero checked is a failure, not a pass.
    expect(found.length, "mounts found").toBe(4);
    expect(found.map((f) => f.at.split(":")[0]).sort()).toEqual([
      "components/billing-actions.tsx",
      "components/buy-credits.tsx",
      "components/pass-upgrade.tsx",
      "components/v2/stream-checkout-modal.tsx",
    ]);
    const without = found.filter((f) => !/\sbleed(\s|=|>|\/)/.test(f.modalTag)).map((f) => `${f.at}  ${f.modalTag.replace(/\s+/g, " ")}`);
    expect(without, "mounts whose Modal has no `bleed`").toEqual([]);
    console.log(`embedded-checkout bleed: ${found.length} mounts checked, ${found.length - without.length} with bleed`);
  });
});
