// What the two discount-switch specs (discount-display.spec.ts, walkthrough/discount-switch.spec.ts) share: the sale percents, the
// words a sale prints (read from the English dictionary), the prices a surface should draw (from price-kit, never typed), and the
// small org rig both specs sign in to.
//
// Outside e2e/walkthrough/ on purpose: that project loads every file in its folder as a spec.
//
// NOTHING HERE IS A MONEY LITERAL. A percent is chosen from the band the product itself declares (`discount-products.ts`, a
// module with zero imports, the same kind of value import `helpers.ts` makes of `platform-fee.ts`); a price comes from `price-kit`
// (the seed) and `salePayMinor` (the half-up rule, guarded against production by e2e-price-kit-parity.test.ts); a sentence comes
// from `en/ui.json`, the dictionary the page renders from. A copy edit or a re-cut of the band moves the expectation with it.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { DISCOUNT_PERCENT_MAX, DISCOUNT_PERCENT_MIN } from "../src/lib/discount-products";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor, type StreamCreditPack } from "../src/lib/stream-credit-packs";
import { TAG, mintLoginPathBySql, withDb } from "./helpers";
import { money, passMinor, proMinor, salePayMinor } from "./price-kit";

export type UiLocale = "en" | "fr" | "es";
const DICTS = new Map<string, Record<string, string>>();
const dictOf = (locale: UiLocale, file: "ui" | "marketing" = "ui"): Record<string, string> => {
  const at = `${locale}/${file}`;
  let d = DICTS.get(at);
  if (!d) {
    d = JSON.parse(readFileSync(fileURLToPath(new URL(`../src/dictionaries/${at}.json`, import.meta.url)), "utf8")) as Record<string, string>;
    DICTS.set(at, d);
  }
  return d;
};

/** The literal words of a marketing-dictionary sentence that come BEFORE its first `{slot}`: what a page prints ahead of the figure,
 *  read from the dictionary so a reword moves the assertion ("worth " from "worth {price}"). Throws on a missing key. */
export function marketingLead(locale: UiLocale, key: string): string {
  const raw = dictOf(locale, "marketing")[key];
  if (raw === undefined) throw new Error(`${locale}/marketing.json has no ${key}`);
  const at = raw.indexOf("{");
  return (at === -1 ? raw : raw.slice(0, at)).trim();
}

/** One UI sentence of `locale` with its `{slots}` filled; a key the dictionary lacks, or a slot left unfilled, throws. */
export function ui(locale: UiLocale, key: string, vars: Record<string, string | number> = {}): string {
  const raw = dictOf(locale)[key];
  if (raw === undefined) throw new Error(`${locale}/ui.json has no ${key}`);
  return raw.replace(/\{(\w+)\}/g, (_, v: string) => {
    if (!(v in vars)) throw new Error(`ui(${locale}, ${key}): no value for {${v}}`);
    return String(vars[v]);
  });
}
/** The English sentence, for the specs that run in English. */
export const en = (key: string, vars: Record<string, string | number> = {}): string => ui("en", key, vars);

// ── The percents ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Three DIFFERENT percents, one per product, so a surface that read another product's switch draws the wrong number and a
// text match fails (one shared percent could not tell the pass's switch from Pro's). All three sit inside the declared band.
/** The Event Pass's: the middle of the band (rounded), so it is neither edge and not a round half. */
export const PASS_PERCENT = Math.round((DISCOUNT_PERCENT_MIN + DISCOUNT_PERCENT_MAX) / 2);
/** Pro's: half the pass's, rounded. */
export const PRO_PERCENT = Math.round(PASS_PERCENT / 2);
/** The Seazn credit packs': the two added, capped at the band's top. */
export const PACK_PERCENT = Math.min(DISCOUNT_PERCENT_MAX, PASS_PERCENT + PRO_PERCENT);
/** A second percent for the pass, for "change the sale while it is on" (a new coupon): any in-band value that is none of the above. */
export const PASS_PERCENT_NEXT = DISCOUNT_PERCENT_MIN + PRO_PERCENT;

// A guard, not a comment: if a band re-cut collapsed two of these into one, or pushed one out of the band, the specs would stop
// distinguishing the products, so the module refuses to load.
{
  const all = [PASS_PERCENT, PRO_PERCENT, PACK_PERCENT, PASS_PERCENT_NEXT];
  if (new Set(all).size !== all.length || all.some((p) => p < DISCOUNT_PERCENT_MIN || p > DISCOUNT_PERCENT_MAX)) {
    throw new Error(`discount-kit: the sale percents must be distinct and inside ${DISCOUNT_PERCENT_MIN}-${DISCOUNT_PERCENT_MAX}: ${all.join(", ")}`);
  }
}

// ── What a sale prints ──────────────────────────────────────────────────────────────────────────────────────────────────
/** The chip's words ("48% off"): the dictionary's `discount.chip`. */
export const chipText = (percent: number, locale: UiLocale = "en"): string => ui(locale, "discount.chip", { percent });

/** The plain-text price slot ("$7.49 (48% off)") a button label or a menu row uses: the dictionary's own chip words in brackets. */
export const inlineSaleText = (fullMinor: number, percent: number): string => `${money(salePayMinor(fullMinor, percent))} (${chipText(percent)})`;

/** The Event Pass's list price, and what the buyer pays at `percent`, as the screens print them. */
export const passList = (): string => money(passMinor("event_pass"));
export const passNow = (percent: number): string => money(salePayMinor(passMinor("event_pass"), percent));

/** The Pro first-payment sentence ("$X for your first month, then $Y/mo" / "...first year, then $Y/yr"), built from the dictionary. */
export function proFirstLine(interval: "monthly" | "annual", percent: number): string {
  const full = proMinor(interval);
  return en(interval === "monthly" ? "discount.proFirstMonth" : "discount.proFirstYear", {
    first: money(salePayMinor(full, percent)),
    then: money(full),
  });
}

/** A Seazn pack's list price and sale price in the suite's currency (usd). `undefined` when the table has no usd price for it. */
export function packPrices(pack: StreamCreditPack, percent: number): { list: string; now: string } | undefined {
  const full = streamPackAmountMinor(pack, "usd");
  return full === undefined ? undefined : { list: money(full), now: money(salePayMinor(full, percent)) };
}

/** The pack a tile's `…buy-pack-<size>` testid names, from the table; throws on a size the table does not hold. */
export function packOfSize(size: number): StreamCreditPack {
  const pack = STREAM_CREDIT_PACKS.find((p) => p.size === size);
  if (!pack) throw new Error(`discount-kit: no Seazn credit pack of size ${size}`);
  return pack;
}

// ── The widths ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The seven phone and tablet widths the e2e matrix covers (the width projects in playwright.config.ts), plus the desktop one. */
export const MATRIX_WIDTHS = [320, 360, 375, 390, 430, 768, 834] as const;
export const DESKTOP_WIDTH = 1280;

// ── The rig ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface FreeRig {
  orgId: string;
  orgSlug: string;
  ownerEmail: string;
  ownerId: string;
  compId: string;
  compSlug: string;
}

/**
 * A community org with its own owner and one unlisted competition (the shape walkthrough/event-pass.spec.ts seeds for its
 * purchases). Its own owner, so a staff grant the walkthrough makes never reaches the shared Pro user, and its own competition,
 * so a pass bought for it touches nobody else's. Unlisted: community holds one public competition and this must not take it.
 */
export async function seedFreeRig(label: string): Promise<FreeRig> {
  const tag = `${TAG}-${randomBytes(4).toString("hex")}`;
  const ownerEmail = `delivered+ds-${label}-${tag}@resend.dev`;
  const orgSlug = `ds-${label}-org-${tag}`;
  const compSlug = `ds-${label}-cup-${tag}`;
  return withDb(async (sql) => {
    const [{ id: ownerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${ownerEmail}, ${"DS Owner " + tag}, true) returning id`;
    const [{ id: orgId }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, status, created_by)
      values (${"DS Org " + tag}, ${orgSlug}, 'active', ${ownerId}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
    // A raw org insert leaves no subscriptions row, and the pass arm only fires while the resolved plan is community, so pin it.
    const [{ id: subId }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status) values (${ownerId}, 'community', 'active') returning id`;
    await sql`update organizations set subscription_id = ${subId} where id = ${orgId}`;
    await sql`
      insert into sports (key, name, module_version, position_catalog)
      values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
      on conflict (key) do nothing`;
    await sql`
      insert into sport_variants (sport_key, key, name, config, is_system)
      values ('generic', 'score', 'Score', ${sql.json({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false })}, true)
      on conflict do nothing`;
    const [{ id: compId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, visibility, branding, ends_on)
      values (${orgId}, ${"DS Cup " + tag}, ${compSlug}, 'unlisted', ${sql.json({})}, ${"2099-12-31"})
      returning id`;
    return { orgId, orgSlug, ownerEmail, ownerId, compId, compSlug };
  });
}

/** Sign `page` in as `email` without the rate-limited magic-link route: the token is minted in the database (CI's way). */
export async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto(await mintLoginPathBySql(email));
  await page.waitForURL((u) => !u.pathname.startsWith("/magic-link") && !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Take the cookie banner off the page for good: it is a fixed overlay that sits over the last card's controls on a fresh context. */
export async function consentDismissed(page: Page): Promise<void> {
  const { CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION } = await import("../src/lib/consent");
  await page.addInitScript(
    ([k, vk, v]) => {
      localStorage.setItem(k, "rejected");
      localStorage.setItem(vk, v);
    },
    [CONSENT_KEY, CONSENT_VERSION_KEY, COOKIE_POLICY_VERSION] as const,
  );
}
