// The host, the mail addresses and the brand name, all derived from the ONE site origin (`siteOrigin()`), so a deployment's
// origin is the only thing that moves when the domain does. Spec §4 (docs/superpowers/specs/2026-12-16-domain-and-brand-migration-seaznsports-design.md).
//
//  * SERVER code only. Code that ships in the BROWSER bundle must not import this file: the constants below parse the origin
//    the moment it is imported. It calls the readers in site-origin.ts (`siteOrigin()`, `siteHost()`, `siteSupportEmail()`).
//  * Server code calls `siteConfig()` at use time (it reads the environment on every call, so a test can stub the origin);
//    the constants below are for server module-level values, fixed when this module is imported.
//  * Both fly files carry the two origin variables equal today, so a server reading OAUTH_BASE_URL and a browser reading
//    the inlined NEXT_PUBLIC_BASE_URL print the same host; nothing pins that, so keep them equal by hand.
//  * `emailDomain` is the hostname WITHOUT one leading `stg.`: staging mails from the apex's addresses while its pages keep
//    `stg.` in the host. A port stays in `host` only; in a dev or harness origin (`localhost:3000`) the mail domain is `localhost`.
//  * An origin that is not a bare origin throws the same SiteOriginNotConfiguredError the boot check throws (parseSiteOrigin).
//
// Type-strip safe: the ONE import is a relative `.ts` (scripts/ import this file under
// `node --experimental-strip-types`), and there are no enums or constructor parameter properties here. A test pins the import
// list (site-config.test.ts); nothing pins the absence of enums or parameter properties, so keep them out by hand.
import { mailDomainOf, parseSiteOrigin, siteOrigin } from "./site-origin.ts";

export interface SiteConfig {
  /** The bare origin: `https://host[:port]`, no trailing slash. */
  origin: string;
  /** `URL.host`: the hostname plus its port, if any. */
  host: string;
  /** `URL.hostname`: no port. */
  hostname: string;
  /** The hostname with ONE leading `stg.` removed. */
  emailDomain: string;
  supportEmail: string;
  privacyEmail: string;
  legalEmail: string;
  plusEmail: string;
}

/** Pure: everything is read off the origin it is given. */
export function deriveSiteConfig(origin: string): SiteConfig {
  const url = parseSiteOrigin(origin);
  const emailDomain = mailDomainOf(url.hostname);
  return {
    origin: url.origin,
    host: url.host,
    hostname: url.hostname,
    emailDomain,
    supportEmail: `support@${emailDomain}`,
    privacyEmail: `support@${emailDomain}`,
    legalEmail: `support@${emailDomain}`,
    plusEmail: `support@${emailDomain}`,
  };
}

/** The configuration of the origin this process is serving, read at call time. */
export function siteConfig(): SiteConfig {
  return deriveSiteConfig(siteOrigin());
}

/** The product's name in text built in code. Equals the English `app.name` (dictionaries/en/common.json); the rename flips both. */
export const BRAND_NAME = "Seazn Sports";

const CONFIG = siteConfig();

export const SITE_HOST: string = CONFIG.host;
export const SITE_HOSTNAME: string = CONFIG.hostname;
export const EMAIL_DOMAIN: string = CONFIG.emailDomain;
export const SUPPORT_EMAIL: string = CONFIG.supportEmail;
export const PRIVACY_EMAIL: string = CONFIG.privacyEmail;
export const LEGAL_EMAIL: string = CONFIG.legalEmail;
export const PLUS_EMAIL: string = CONFIG.plusEmail;
