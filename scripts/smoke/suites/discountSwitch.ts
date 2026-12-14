// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { BASE, check, newSession, raw, signIn, skip, smokeDb, smokeStripe, tag, setStaff, v1 } from "../harness.ts";
import { stripeArmTarget } from "../stripe-target.ts";
// A zero-import app module (the band and the product list), importable under `node --experimental-strip-types`; the band is read from
// the code that enforces it, so a re-cut moves this suite with it.
import {
  DISCOUNT_PERCENT_MAX,
  DISCOUNT_PERCENT_MIN,
  DISCOUNT_PRODUCTS,
  isDiscountMonths,
  isDiscountPercent,
  type DiscountProduct,
} from "../../../apps/web/src/lib/discount-products.ts";

/**
 * The discount switch at the wire (discount switch PR, Task 8; spec 2026-12-13): staff put the Event Pass on sale through
 * `PUT /api/admin/settings`, and the checkout it opens carries the sale.
 *
 * KEYLESS (always): only a superadmin may switch a sale (a customer and a support member are refused 401); a percent outside the
 * band, a fraction, an ON with no percent, an unknown product and a stray key are each refused 422; and a refusal writes NOTHING (the
 * count of `discount.*` rows and of `discount_set` staff-log rows is the same after as before). An OFF with nothing stored is a 409.
 *
 * STRIPE (only with a test-mode STRIPE_SECRET_KEY, the Event Pass price synced in that sandbox, AND a target server started on this machine
 * (`stripeArmTarget`: the accepted write mints the coupon with the SERVER's key, which the runner's key says nothing about); skips cleanly
 * otherwise, counted as a SKIP and never as a pass): a community buyer with one competition opens the pass checkout, and the session is read back from STRIPE.
 *   OFF  the promotion-code box is on and no coupon is attached;
 *   ON   the coupon the staff write minted is attached (`discounts`), there is NO promotion-code box, and Stripe's own total is its own
 *        subtotal less the percent, rounded half-up, which is the figure every buyer surface prints (the independent authority here is
 *        Stripe's subtotal, never a price this suite types);
 *   a CHANGED percent (the sequence: the switch is already on) mints a new coupon and the next checkout carries the new one;
 *   OFF again: the box is back and no coupon rides. A second OFF changes nothing and logs nothing.
 * Another product beside it: Pro, whose switch was never turned on, still opens its checkout with the box (when its catalogue is
 * synced), so a sale does not leak across products.
 * PRO'S LENGTH (when that same catalogue is synced; a counted SKIP otherwise): staff switch `pro` ON with `months: 3` through the route, and
 * STRIPE's coupon is `repeating` for 3 months (the expected count is the request body's, never read back from the coupon the code made); a
 * second ON with `months: 5` at the same percent mints a DIFFERENT coupon, which is `repeating` for 5 months. The Pro row is put back as
 * found and both coupons deleted, in `finally`.
 *
 * Its own staff, support and buyer sign-ins; nothing from SubsetCtx. The row the Event Pass sale writes is put back as found (or removed)
 * and the coupons it minted are deleted from the sandbox, in `finally`.
 */
export async function discountSwitchSuite(): Promise<void> {
  const db = smokeDb();
  let checks = 0;
  const count = (label: string, cond: boolean) => {
    checks += 1;
    check(label, cond);
  };
  let stripeChecks = 0;
  const stripeCount = (label: string, cond: boolean) => {
    stripeChecks += 1;
    count(label, cond);
  };
  const product: DiscountProduct = "event_pass";
  const key = `discount.${product}`;
  // Inputs, inside the band the code enforces. 50 carries a SINGLE factor of two, so an odd subtotal lands on an exact half there (the
  // only place the price shown and the price Stripe charges can part); the premise below asserts that against Stripe's own subtotal
  // instead of assuming it. The expected discount is computed from that subtotal, never typed.
  const PERCENT = 50;
  // The second percent is derived from this run's `tag` (a base-36 timestamp), over the band less PERCENT, so two runs that share the sandbox
  // (another PR's, a cancelled run's) use different ones. It is the body the customer, the support member and the malformed requests send and
  // are refused, and then the body a superadmin sends and is accepted (the positive pair of every refusal), and the coupon-minted witness
  // below recognises a coupon at this percent as one a refused write minted. A fixed percent was shared by every run, so one run's accepted
  // write could read as another's refused one. "Differ" is a probability, not a guarantee: the band holds one value fewer than 86, so two
  // runs collide about one time in 85, which is why the witness also counts only coupons CREATED since this run began.
  const bandLessPercent = Array.from({ length: DISCOUNT_PERCENT_MAX - DISCOUNT_PERCENT_MIN + 1 }, (_, i) => DISCOUNT_PERCENT_MIN + i).filter((p) => p !== PERCENT);
  // FNV-1a over the tag's characters: consecutive millisecond tags land on unrelated percents, where `parseInt(tag, 36) % n` would walk by one.
  const tagHash = [...tag].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const NEXT_PERCENT = bandLessPercent[tagHash % bandLessPercent.length];
  count("discount switch: premise: both sale percents are inside the band the code enforces", isDiscountPercent(PERCENT) && isDiscountPercent(NEXT_PERCENT) && PERCENT !== NEXT_PERCENT);
  // A coupon that APPEARS at any of these, for this product, while the refusals run, was minted by a write that should have been refused.
  const REFUSED_PERCENTS = [DISCOUNT_PERCENT_MIN - 1, DISCOUNT_PERCENT_MAX + 1, PERCENT + 0.5, NEXT_PERCENT];
  const isRefusedCoupon = (c: { metadata: Record<string, string> | null; percent_off: number | null }) =>
    c.metadata?.seazn_discount === product && c.percent_off !== null && REFUSED_PERCENTS.includes(c.percent_off);

  const staffEmail = `delivered+discsw_staff_${tag}@resend.dev`;
  const supportEmail = `delivered+discsw_support_${tag}@resend.dev`;
  const buyerEmail = `delivered+discsw_buyer_${tag}@resend.dev`;
  const staff = newSession();
  const support = newSession();
  const buyer = newSession();
  const mintedCoupons: string[] = [];
  const priorRow = await db<{ value: unknown }[]>`select value from platform_settings where key = ${key}`;
  // Pro's row, for the length leg: put back as found, like the pass's, and switched OFF only if this run switched it on.
  const proKey = "discount.pro";
  const priorProRow = await db<{ value: unknown }[]>`select value from platform_settings where key = ${proKey}`;
  let sentProOn = false;

  const rowCount = async () => (await db<{ n: number }[]>`select count(*)::int as n from platform_settings where key like 'discount.%'`)[0].n;
  const auditCount = async () =>
    (await db<{ n: number }[]>`select count(*)::int as n from staff_audit_log where action = 'discount_set' and target_id = ${key}`)[0].n;
  const stored = async () => (await db<{ value: { on?: boolean; percent?: number; couponId?: string } }[]>`select value from platform_settings where key = ${key}`)[0]?.value;
  const storedPro = async () =>
    (await db<{ value: { on?: boolean; percent?: number; months?: number; couponId?: string } }[]>`select value from platform_settings where key = ${proKey}`)[0]?.value;
  const put = (s: typeof staff, discount: unknown) => raw(s, "/api/admin/settings", "PUT", { discount });
  // Whether this run ever sent the accepted ON write. The cleanup below switches the sale OFF only if it did: a run that skipped its Stripe arm
  // (a target that is not on this machine, no sandbox key) sent the server nothing that needs undoing, and an unconditional OFF would switch off a
  // sale somebody else turned on.
  let sentAcceptedOn = false;

  try {
    await signIn(staff, staffEmail);
    await signIn(support, supportEmail);
    const buyerAuth = await signIn(buyer, buyerEmail);
    await setStaff(staffEmail, "superadmin");
    await db`update users set is_staff = true, staff_role = 'support' where email = ${supportEmail}`;

    // Seconds since the epoch, taken before the first refusal: the Stripe arm below counts only coupons created after it (less a little clock
    // skew between this machine and Stripe), so a coupon another run or an old cancelled one left at a refused percent is not this run's.
    const runStartedAt = Math.floor(Date.now() / 1000) - 30;

    // --- KEYLESS ---------------------------------------------------------------------------------------------------------------
    const rowsBefore = await rowCount();
    const auditBefore = await auditCount();
    const on = (percent?: number) => ({ product, on: true, ...(percent === undefined ? {} : { percent }) });
    // One VALID body, refused by who sends it: the same object a superadmin later sends and has applied (the pair, in the Stripe arm).
    const validBody = on(NEXT_PERCENT);
    count("discount switch: a customer is refused (401)", (await put(buyer, validBody)).status === 401);
    count("discount switch: a support member is refused (401)", (await put(support, validBody)).status === 401);
    for (const [label, body] of [
      [`below the band (${DISCOUNT_PERCENT_MIN - 1})`, on(DISCOUNT_PERCENT_MIN - 1)],
      [`above the band (${DISCOUNT_PERCENT_MAX + 1})`, on(DISCOUNT_PERCENT_MAX + 1)],
      ["a fraction", on(PERCENT + 0.5)],
      ["a numeric string", { product, on: true, percent: String(NEXT_PERCENT) }],
      ["an ON with no percent", on()],
      ["an unknown product", { product: "pro_plus", on: true, percent: PERCENT }],
      ["a stray key", { ...on(NEXT_PERCENT), coupon: "co_not_yours" }],
    ] as const) {
      const res = await put(staff, body);
      count(`discount switch: a superadmin's ${label} is refused (422), before any Stripe call`, res.status === 422);
    }
    count(
      "discount switch: a refusal wrote nothing (no row, no staff-log row)",
      (await rowCount()) === rowsBefore && (await auditCount()) === auditBefore,
    );
    // An OFF with nothing stored: a product that has no row, if any (a shared dev database may hold them all).
    const stored409 = await db<{ key: string }[]>`select key from platform_settings where key like 'discount.%'`;
    const bare = DISCOUNT_PRODUCTS.find((p) => !stored409.some((r) => r.key === `discount.${p}`));
    if (bare) {
      count(`discount switch: an OFF on ${bare}, which has never been on, is refused (409)`, (await put(staff, { product: bare, on: false })).status === 409);
    } else {
      skip("discount switch: every product already has a stored row here, so there is none to refuse an OFF on");
    }

    // --- STRIPE ----------------------------------------------------------------------------------------------------------------
    // The Stripe client and the first coupon listing are made HERE, after every keyless check above has run, so a key Stripe refuses (revoked,
    // another account's) or a Stripe that cannot be reached skips only this arm and never the eleven checks that need no Stripe at all.
    const armed = await (async () => {
      // The target first: the accepted write below is made by the SERVER with its own key, so the runner's test-mode key proves nothing about what
      // it would mint (m6). A server that is not on this machine is not vouched for, and no accepted write is sent to it.
      const target = stripeArmTarget(BASE);
      if (!target.ok) {
        skip(`discount switch: Stripe arm skipped (${target.why})`);
        return null;
      }
      const key = process.env.STRIPE_SECRET_KEY;
      if (!key || !(key.startsWith("sk_test") || key.startsWith("rk_test"))) {
        skip("discount switch: Stripe arm skipped (no test-mode STRIPE_SECRET_KEY)");
        return null;
      }
      try {
        const client = await smokeStripe();
        return { stripe: client, coupons: (await client.coupons.list({ limit: 100 })).data };
      } catch (err) {
        skip(`discount switch: Stripe arm skipped (Stripe refused the key or could not be reached: ${err instanceof Error ? err.message : String(err)})`);
        return null;
      }
    })();
    if (!armed) return;
    const { stripe } = armed;
    // Coupons created since this run began at a percent a refused write carried: minted by a write that should have been refused. The refusals
    // above ran before any accepted write of this run, so at this point there must be none. A coupon it finds is still cleaned up, so a red
    // run leaves nothing behind.
    const appeared = armed.coupons.filter((c) => c.created >= runStartedAt && isRefusedCoupon(c));
    mintedCoupons.push(...appeared.map((c) => c.id));
    stripeCount(
      "discount switch: every refusal above (customer, support, out of band, fraction, string, stray key) happened BEFORE Stripe: no coupon at a refused percent was created in Stripe while they ran",
      appeared.length === 0,
    );
    const comp = await v1(buyer, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Discount Cup ${tag}`, visibility: "unlisted" });
    const compId = (comp.json.data as { id?: string } | undefined)?.id;
    count("discount switch: the buyer's competition exists", comp.status === 201 && !!compId);
    buyer.cookies["seazn_org"] = buyerAuth.org_id;

    const open = async (path: string, body: unknown) => {
      const res = await raw(buyer, path, "POST", body);
      const secret = (res.json.data as { client_secret?: string } | undefined)?.client_secret ?? "";
      const id = secret.split("_secret_")[0];
      return { status: res.status, session: id ? await stripe.checkout.sessions.retrieve(id) : null };
    };
    const openPass = () => open("/api/billing/pass-checkout", { competition_id: compId });
    const couponsOn = (s: { discounts?: { coupon: unknown }[] | null } | null) =>
      (s?.discounts ?? []).flatMap((d) => (typeof d.coupon === "string" ? [d.coupon] : d.coupon && typeof d.coupon === "object" ? [(d.coupon as { id: string }).id] : []));

    // --- PRO'S LENGTH (sale months, plan-billing-redesign PR 6 Task 3) ------------------------------------------------------------
    // Needs only the Pro catalogue, never the Event Pass price, so it runs from BOTH exits of the pass arm (a sandbox that has Pro synced but
    // not the pass still proves it). The months the REQUEST carries are the expected values: the coupon Stripe holds must say the same,
    // whatever the code that minted it believed. Two different lengths at one percent, so a coupon that ignored the months (or a second ON
    // that reused the first coupon) is red. A catalogue that is not synced is a counted SKIP, never a pass.
    const proMonthsLeg = async (proSynced: boolean, proStatus: number): Promise<void> => {
      if (!proSynced) {
        skip(`discount switch: Pro's sale length skipped (the Pro checkout answered ${proStatus}: the catalogue is probably not synced)`);
        return;
      }
      const MONTHS_A: number = 3;
      const MONTHS_B: number = 5;
      count("discount switch: premise: both sale lengths are ones the code accepts and differ", isDiscountMonths(MONTHS_A) && isDiscountMonths(MONTHS_B) && MONTHS_A !== MONTHS_B);
      const proOn = (months: number) => ({ product: "pro", on: true, percent: PERCENT, months });
      sentProOn = true;
      const a = await put(staff, proOn(MONTHS_A));
      stripeCount(`discount switch: staff switch Pro on for ${MONTHS_A} months (200)`, a.status === 200);
      const rowA = await storedPro();
      if (rowA?.couponId) mintedCoupons.push(rowA.couponId);
      stripeCount(
        "discount switch: Pro's row stores the months the request carried, with a coupon",
        rowA?.on === true && rowA.percent === PERCENT && rowA.months === MONTHS_A && typeof rowA.couponId === "string" && rowA.couponId !== "",
      );
      const couponA = rowA?.couponId ? await stripe.coupons.retrieve(rowA.couponId).catch(() => null) : null;
      stripeCount(
        `discount switch: STRIPE holds that coupon as repeating for ${MONTHS_A} months, at the typed percent, tagged for Pro`,
        couponA?.duration === "repeating" &&
          couponA.duration_in_months === MONTHS_A &&
          couponA.percent_off === PERCENT &&
          couponA.valid === true &&
          couponA.metadata?.seazn_discount === "pro",
      );
      const b = await put(staff, proOn(MONTHS_B));
      stripeCount(`discount switch: staff change the length to ${MONTHS_B} months at the same percent (200)`, b.status === 200);
      const rowB = await storedPro();
      if (rowB?.couponId) mintedCoupons.push(rowB.couponId);
      stripeCount(
        "discount switch: a changed length mints a NEW coupon (a coupon is immutable), never the first one reused",
        rowB?.months === MONTHS_B && !!rowB.couponId && !!rowA?.couponId && rowB.couponId !== rowA.couponId,
      );
      const couponB = rowB?.couponId ? await stripe.coupons.retrieve(rowB.couponId).catch(() => null) : null;
      stripeCount(
        `discount switch: STRIPE holds the second coupon as repeating for ${MONTHS_B} months`,
        couponB?.duration === "repeating" && couponB.duration_in_months === MONTHS_B && couponB.percent_off === PERCENT,
      );
    };

    const baseline = await openPass();
    if (baseline.status !== 200 || !baseline.session) {
      skip(`discount switch: Stripe arm skipped (the pass checkout answered ${baseline.status}: the Event Pass price is probably not synced in this sandbox)`);
      // The Pro length leg does not need the pass: run it on its own catalogue.
      const proAlone = await open("/api/billing/checkout", { plan_key: "pro", interval: "monthly" });
      await proMonthsLeg(proAlone.status === 200 && !!proAlone.session, proAlone.status);
      return;
    }
    stripeCount(
      "discount switch: sale OFF: the pass checkout has the promotion-code box and carries no coupon",
      baseline.session.allow_promotion_codes === true && couponsOn(baseline.session).length === 0,
    );

    // ON through the real route.
    sentAcceptedOn = true;
    const onRes = await put(staff, on(PERCENT));
    stripeCount("discount switch: staff switch the Event Pass on at the typed percent (200)", onRes.status === 200);
    const row = await stored();
    stripeCount(
      "discount switch: the row is stored on, at that percent, with the coupon the write minted",
      row?.on === true && row.percent === PERCENT && typeof row.couponId === "string" && row.couponId !== "",
    );
    if (row?.couponId) mintedCoupons.push(row.couponId);
    const coupon = row?.couponId ? await stripe.coupons.retrieve(row.couponId).catch(() => null) : null;
    stripeCount(
      "discount switch: STRIPE holds that coupon at the typed percent, usable, and tagged for the Event Pass",
      coupon?.percent_off === PERCENT && coupon.valid === true && coupon.metadata?.seazn_discount === product,
    );
    stripeCount("discount switch: the switch-on wrote exactly one staff-log row", (await auditCount()) === auditBefore + 1);

    const sale = await openPass();
    stripeCount("discount switch: sale ON: the pass checkout opens (200)", sale.status === 200 && !!sale.session);
    const s = sale.session;
    stripeCount("discount switch: sale ON: the session carries the stored coupon and nothing else", JSON.stringify(couponsOn(s)) === JSON.stringify([row?.couponId]));
    stripeCount("discount switch: sale ON: NO promotion-code box beside a sale (Stripe refuses both)", s?.allow_promotion_codes !== true);
    const subtotal = s?.amount_subtotal ?? 0;
    const takenOff = Math.round((subtotal * PERCENT) / 100);
    stripeCount(
      "discount switch: premise: at this percent Stripe's own subtotal sits on an exact HALF, so the half-up rule is what is checked below, not a round figure",
      subtotal > 0 && (subtotal * PERCENT) % 100 === 50,
    );
    stripeCount(
      "discount switch: sale ON: Stripe's total is ITS OWN subtotal less the percent, half-up, and its discount line says so",
      subtotal > 0 && s?.amount_total === subtotal - takenOff && s?.total_details?.amount_discount === takenOff,
    );
    stripeCount("discount switch: sale ON: a different session from the one the box was on", s?.id !== baseline.session.id);

    // ANOTHER PRODUCT: Pro's switch was never turned on.
    const pro = await open("/api/billing/checkout", { plan_key: "pro", interval: "monthly" });
    const proSynced = pro.status === 200 && !!pro.session;
    if (pro.status === 200 && pro.session) {
      stripeCount(
        "discount switch: another product: Pro, never switched on, still opens WITH the box and no coupon while the pass is on sale",
        pro.session.allow_promotion_codes === true && couponsOn(pro.session).length === 0,
      );
    } else {
      skip(`discount switch: the Pro leg skipped (the Pro checkout answered ${pro.status}: the catalogue is probably not synced)`);
    }

    // SEQUENCE: the sale is already on; change the percent.
    const changed = await put(staff, validBody);
    stripeCount(
      "discount switch: the sale is already on; the SAME body the customer and the support member were refused (401) is accepted from a superadmin (200)",
      changed.status === 200,
    );
    const row2 = await stored();
    if (row2?.couponId) mintedCoupons.push(row2.couponId);
    // The pair of the witness: the SAME predicate, over a fresh listing, DOES find the coupon an accepted write mints. `some`, not
    // "exactly one": the shared sandbox may hold other coupons at this percent (another run's, a cancelled run's), which are not ours.
    const seen = (await stripe.coupons.list({ limit: 100 })).data.filter(isRefusedCoupon);
    stripeCount(
      "discount switch: the witness is not blind: the same predicate finds the coupon that the accepted write minted",
      !!row2?.couponId && seen.some((c) => c.id === row2.couponId),
    );
    stripeCount(
      "discount switch: a changed percent mints a NEW coupon (a coupon is immutable) and stores it",
      row2?.percent === NEXT_PERCENT && !!row2.couponId && row2.couponId !== row?.couponId,
    );
    const resale = await openPass();
    stripeCount(
      "discount switch: the next checkout carries the NEW coupon, never the old one",
      JSON.stringify(couponsOn(resale.session)) === JSON.stringify([row2?.couponId]) &&
        resale.session?.total_details?.amount_discount === Math.round(((resale.session?.amount_subtotal ?? 0) * NEXT_PERCENT) / 100),
    );

    // OFF.
    const auditOn = await auditCount();
    const off = await put(staff, { product, on: false });
    stripeCount("discount switch: staff switch the Event Pass off (200)", off.status === 200 && (await stored())?.on === false);
    const after = await openPass();
    stripeCount(
      "discount switch: sale OFF again: the checkout is back to the promotion-code box with no coupon",
      after.status === 200 && after.session?.allow_promotion_codes === true && couponsOn(after.session).length === 0 && after.session?.total_details?.amount_discount === 0,
    );
    stripeCount("discount switch: the switch-off wrote one staff-log row", (await auditCount()) === auditOn + 1);
    const again = await put(staff, { product, on: false });
    stripeCount(
      "discount switch: a second OFF changes nothing: 200, and no new staff-log row",
      again.status === 200 && (await auditCount()) === auditOn + 1,
    );

    await proMonthsLeg(proSynced, pro.status);
  } finally {
    // Put the sale OFF through the route (it drops the cache), then restore the row as found, and delete the coupons it minted.
    if (sentAcceptedOn) await put(staff, { product, on: false }).catch(() => undefined);
    if (sentProOn) await put(staff, { product: "pro", on: false }).catch(() => undefined);
    if (priorRow.length === 0) await db`delete from platform_settings where key = ${key}`;
    else await db`update platform_settings set value = ${db.json(priorRow[0].value as Parameters<typeof db.json>[0])} where key = ${key}`;
    if (sentProOn) {
      if (priorProRow.length === 0) await db`delete from platform_settings where key = ${proKey}`;
      else await db`update platform_settings set value = ${db.json(priorProRow[0].value as Parameters<typeof db.json>[0])} where key = ${proKey}`;
    }
    if (mintedCoupons.length > 0 && process.env.STRIPE_SECRET_KEY) {
      const stripe = await smokeStripe();
      for (const id of mintedCoupons) await stripe.coupons.del(id).catch(() => undefined);
    }
    await setStaff(staffEmail, null).catch(() => undefined);
    await db`update users set is_staff = false, staff_role = null where email = ${supportEmail}`;
    // Anti-vacuity: the keyless half always runs, and the Stripe half either ran or said it skipped.
    check(`discount switch: anti-vacuity: ${checks} checks ran (${stripeChecks} against Stripe)`, checks >= 11);
    await db.end();
  }
}
