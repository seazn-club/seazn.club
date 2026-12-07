// What Stripe was MEASURED to do with `customer_update` on a reused customer, from paying real hosted Checkout Sessions in the sandbox on
// 2026-12-07 (a customer with these facts paid a session sent with this update and tax-ID setting; `after` is what the customer held
// afterwards, for a card whose cardholder is "Pat Cardholder"). One table, read by the pure helper's test and by the sweep over the five
// real builders, so the two cannot drift apart.
export const MEASURED_CUSTOMER_UPDATE = [
  { facts: { hasStreetAddress: true, hasName: true }, update: undefined, taxId: false, after: "name and street kept" },
  { facts: { hasStreetAddress: false, hasName: true }, update: { address: "auto" }, taxId: false, after: "name kept, country and postcode saved" },
  { facts: { hasStreetAddress: true, hasName: false }, update: { name: "auto" }, taxId: true, after: "street kept, name = cardholder" },
  { facts: { hasStreetAddress: false, hasName: false }, update: { address: "auto", name: "auto" }, taxId: true, after: "country and postcode saved, name = cardholder" },
] as const;
