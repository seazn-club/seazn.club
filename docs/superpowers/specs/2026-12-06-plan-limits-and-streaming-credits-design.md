# Plan limits, Event Pass, Enterprise removal and streaming credits — design (2026-12-06)

Supersedes the 2026-11-21 plan-limits design where they disagree (that design dropped Event Pass; the owner later kept it). One PR. Every figure below is an owner ruling (2026-11-21 → 2026-12-06) unless marked *rec*.

## 1. Why

- More Free → Pro conversion, pushed by growth and leverage, never by walls in the middle of an event.
- Card fees that cover Stripe's cost.
- One simple price list: Community, Pro and a single Event Pass. Enterprise is removed.
- Streaming re-priced now that the score overlay is drawn on the phone (or by OBS), not on Seazn servers.

## 1b. Principle: change by switch, not by redesign

Every figure and every sellable thing in this design must be changeable or switched off without a redesign:
- **Numbers live in one place.** Plan figures are `plan_entitlements` rows, including the new streaming keys: monthly Seazn credits, YouTube-free on/off, courts streaming at once, and chess credits per 16 players. Prices live in the Stripe price config and the pack config. Changing a number is a one-line data change plus a sync.
- **Everything reads from that place.** That covers the pricing page, plan cards, comparison matrix, in-product prompts, Credits tab, stream setup, chess receipt, emails, /admin and help tokens. The hand-typed figures in today's 13 files are replaced by reads. Tests take their expected values from the same data.
- **Every sellable thing has an off switch:** Event Pass on sale, each credit pack on sale, the Seazn-hosted option, YouTube-free on the pass, and the court limit. Switching one off hides it everywhere it is sold or offered (pricing, checkout, menus) in one move. Customers who already bought it keep what they paid for.
- **Who flips what:** a global number or switch is a reviewed data change (migration or config), not a staff screen. Per-organisation exceptions stay in /admin overrides.

## 2. Plan figures

| | Community | Pro | Event Pass (one-off) |
|---|---|---|---|
| Price | free | unchanged | $29.99 / €27.99 / £24.99 / ₹1,499 |
| Entrants per division | 32 | format max (NULL in `plan_entitlements`) | format max |
| Divisions per competition | 4 | 15 (was 20) | 25 |
| Active competitions | 2 (was 3) | unlimited | — (plan's) |
| Saved teams (`teams.max`, org-wide; team entrants do not count) | 16 (was 8) | 100 | — |
| Advanced formats (Americano, ladder) | off | on | on |
| Card fee on entry fees | 5% | **3%** (was 2%) | 2.5% |
| AI credits | 3 / month | 8 / month | 10, expire with the pass |
| Seazn credits | **5 / month** | **20 / month per organisation** | **10**, expire with the pass |
| Courts streaming at once | **1** | **4** | **8** |

- A competition keeps the fee it locked at creation. The fee-lock rule is unchanged.
- No plan-based match limit. No competition-wide entrant cap: caps are per division only.

## 3. Doors and prompts

- The cap is enforced at every entrant door. A running division is never blocked: late entry and Reinstate stay allowed past the cap.
- The builder states the limit before the wall. Desks show an 80% line with the fee saving in money, and an at-cap prompt.
- Registration closes as "full" at the cap. Players never see plan copy or a paywall.
- Staff can still override any figure per organisation (`org_entitlement_overrides`). There is no customer "request more" button.

## 4. Event Pass

- One rung. The old L rung is deleted, and size packs are dropped.
- The clock starts at the first match (scored or started, in any division). It runs for 30 days, with a safety stop 90 days after purchase.
- At expiry nothing stops mid-event: existing entrants stay, nobody new is added above 32, the fee returns to 5%, and unused pass credits expire.
- The pass can be bought on top of Pro (it beats Pro on divisions, 25 against 15, and on free YouTube streaming).
- *rec, owner to confirm:* the pass price does NOT count toward Pro. The pass is generous and its clock starts only at the first match, so a buyer already gets full value; a credit would add a Stripe coupon path for little gain. (Replaces the 11-22 "credited toward Pro within 30 days".)
- The `passGrants` smoke becomes a named suite that `SMOKE_ONLY` can select.

## 5. Enterprise removed

- Nothing a customer or staff member sees is named Enterprise: no plan row, label, badge, help page, copy or `ENTERPRISE_FEATURES`.
- An unknown or legacy plan key resolves to Community. Repoint existing rows first, then delete.
- `api.write` is granted by staff per organisation through `org_entitlement_overrides`. No plan grants it, and help says "contact us".
- The API rate limit reads the resolved plan, not the raw key. The fix is in `server/api-v1/auth.ts`.
- Sandbox Stripe Enterprise prices are archived. Live prices are archived only on the owner's go.

## 6. Streaming and Seazn credits

| Stream path | Community | Pro | Event Pass |
|---|---|---|---|
| OBS (overlay page; realtime messages only) | free | free | free |
| Phone overlay → YouTube | 1 credit / match | 1 credit / match | **free** for the pass's 30 days |
| Seazn-hosted | 1 credit / match | 1 credit / match | 1 credit / match |

- One credit covers one match of up to 3 hours. The restart rules are unchanged.
- **Courts streaming at once** counts phone and Seazn-hosted sessions (1 / 4 / 8). OBS is not counted, because Seazn starts no session for it. The limit applies to Event Pass streams even though they are free.
- **Packs** (1 / 5 / 20 credits):

  | Currency | 1 credit | 5 credits | 20 credits |
  |---|---|---|---|
  | USD | $1.99 | $8.99 | $29.99 |
  | GBP | £1.79 | £7.49 | £24.99 |
  | EUR | €1.99 | €8.49 | €27.99 |
  | INR | ₹99 | ₹449 | ₹1,499 |

- Credits bought at the old price stay valid.
- **Online chess** keeps its price in money: 2 credits per 16 players, 4 with cameras (was 1 and 2).
- **The streaming menu** offers Seazn-hosted as an option the organiser turns on. The copy says when it is the better choice: short matches, a YouTube channel newly approved for live streaming or a newly opened account, and matches with players under 18. It is offered so YouTube does not block or restrict the channel. There is no per-match suggestion and no automatic detection.
- **Destination is chosen per match.** Before every match goes live, the organiser picks where it streams: YouTube or Seazn-hosted (once Seazn-hosted is turned on). The choice and its credit cost are shown at that step; nothing is fixed per competition.

## 6b. Every surface that states a figure

Every place a plan figure, fee, credit count, pack price, court limit or the word Enterprise appears is updated in this PR, in all 4 locales where it is customer copy:
- marketing: pricing page, plan cards, comparison matrix, product pages (streaming, chess, formats), the `1 · 5 · 20` pack line, any marketing screenshot or demo that draws them;
- in-product: plan cards, upgrade prompts, builder and desk limit lines, Credits tab, stream setup, chess receipt, checkout, emails;
- staff: /admin plan matrix, org page entitlements, overrides UI, adjustment labels (1280 only);
- help and blog: figures as `{{plan:…}}` tokens where the cell is an integer; NULL cells (Pro entrants) worded as "the format's maximum", never a typed number;
- tests and goldens that pin the old figures move with them (derived from `plan_entitlements`, not retyped).

## 7. Not in scope

- The Plan & Billing page redesign (its own PR, after this one).
- Contact-request retention.
- 3-D Secure confirmation.
- A Seazn-hosted viewer-minute cap (owner dropped it on 2026-12-06).

## 8. Left to the plan

- The migration number: V577 or the next free number, re-checked at build time.
- Where the concurrency count lives.
- How the YouTube phone path learns that the organisation holds a live pass.
- The 13 files with hand-typed figures, in 4 locales.
- Help tokens that throw on a NULL cell (Pro entrants).
- The chess tests' Community-64 literals.
