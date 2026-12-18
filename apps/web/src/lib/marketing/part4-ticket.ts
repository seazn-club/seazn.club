import { FEE_BPS_KEY, feeNumber, isFeeBps } from "@/lib/fee-rate";
import { t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { onSale } from "@/lib/on-sale";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";

const DIVS_KEY = "divisions.per_competition.max";
const ENTRANTS_KEY = "entrants.per_division.max";

export async function loadPart4Ticket(
  d: Dict,
  lang: Locale,
  opts: { usesAdvancedFormats?: boolean } = {},
) {
  const matrix = await loadPricingMatrix().catch(() => ({}) as Awaited<ReturnType<typeof loadPricingMatrix>>);
  const common = (k: string, vars?: Record<string, string | number>) => t(d, `for.shared.${k}` as never, vars as never);

  const feeFor = (plan: string): string | null => {
    const bps = matrix[FEE_BPS_KEY]?.[plan]?.int_value;
    return isFeeBps(bps) ? feeNumber(bps, lang) : null;
  };
  const intFor = (key: string, plan: string): number | null => {
    const v = matrix[key]?.[plan]?.int_value;
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  };
  const labelFor = (plan: string, capKey: string, plainKey: string): string => {
    const divs = intFor(DIVS_KEY, plan);
    const entrants = intFor(ENTRANTS_KEY, plan);
    return divs !== null && entrants !== null
      ? common(capKey, { divs, entrants })
      : common(plainKey);
  };

  const commFee = feeFor("community");
  const passOnSale = onSale("event_pass");
  const passFee = passOnSale ? feeFor("event_pass") : null;
  const proFee = feeFor("pro");

  const rows = [
    {
      label: labelFor("community", "ticket.communityCap", "ticket.communityPlain"),
      value: commFee ? common("ticket.feeValue", { fee: commFee }) : common("ticket.seePricing"),
    },
    ...(passOnSale
      ? [
          {
            label: labelFor("event_pass", "ticket.passCap", "ticket.passPlain"),
            value: passFee ? common("ticket.feeValue", { fee: passFee }) : common("ticket.seePricing"),
          },
        ]
      : []),
    {
      label: labelFor("pro", "ticket.proCap", "ticket.proPlain"),
      value: proFee ? common("ticket.feeValue", { fee: proFee }) : common("ticket.seePricing"),
    },
  ];

  const stub = opts.usesAdvancedFormats
    ? {
        top: common("ticket.stubTopAdvanced"),
        big: common("ticket.stubProBig"),
        bottom: common("ticket.stubProBottom"),
        href: "/pricing",
      }
    : passOnSale
      ? {
          top: common("ticket.stubTopEvent"),
          big: common("ticket.stubPassBig"),
          bottom: common("ticket.stubPassBottom"),
          href: "/pricing",
        }
      : {
          top: common("ticket.stubTopEvent"),
          big: common("ticket.stubProBig"),
          bottom: common("ticket.stubProBottom"),
          href: "/pricing",
        };

  return { rows, stub, kicker: common("ticket.kicker"), heading: common("ticket.heading") };
}
