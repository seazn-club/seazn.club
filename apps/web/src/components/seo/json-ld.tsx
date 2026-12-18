import { serializeJsonLd } from "@/lib/seo-ld";

export {
  breadcrumbLd,
  faqLd,
  mobileApplicationLd,
  organizationLd,
  pricingSoftwareApplicationLd,
  serializeJsonLd,
  softwareApplicationLd,
  webToolApplicationLd,
  websiteLd,
  type PricingOfferInput,
} from "@/lib/seo-ld";

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
