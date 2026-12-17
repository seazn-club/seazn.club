// site-config: the host, the mail addresses and the brand name, derived from the ONE site origin (siteOrigin()). Spec §4
// (docs/superpowers/specs/2026-12-16-domain-and-brand-migration-seaznsports-design.md), plan R3 and R8.
// The derivation and constants cases type their expected values from ALT_HOST / ALT_HOSTNAME (_site-fixtures.ts), the spec's
// mail rules or the English dictionary. The one exception is "the module constants equal deriveSiteConfig(siteOrigin())": a
// consistency check that the exported constants and deriveSiteConfig() agree under vitest.config's origin pin, so its expected
// values are read back from deriveSiteConfig() by design.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import type * as TS from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as siteConfigModule from "@/lib/site-config";
import {
  BRAND_NAME,
  EMAIL_DOMAIN,
  LEGAL_EMAIL,
  PLUS_EMAIL,
  PRIVACY_EMAIL,
  SITE_HOST,
  SITE_HOSTNAME,
  SUPPORT_EMAIL,
  deriveSiteConfig,
  siteConfig,
} from "@/lib/site-config";
import { SiteOriginNotConfiguredError, siteOrigin } from "@/lib/site-origin";
import { ALT_HOST, ALT_HOSTNAME, ALT_ORIGIN, stgOrigin, stubOrigin } from "./_site-fixtures";

const ts: typeof TS = createRequire(import.meta.url)("typescript");
const HERE = dirname(fileURLToPath(import.meta.url));

/** The English app name: the ONE authority for the brand (B2 flips it there), read from the dictionary file. */
function englishAppName(): string {
  const common = JSON.parse(readFileSync(resolve(HERE, "../../dictionaries/en/common.json"), "utf8")) as Record<string, unknown>;
  const name = common["app.name"];
  if (typeof name !== "string" || name.length === 0) throw new Error("dictionaries/en/common.json has no app.name");
  return name;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("deriveSiteConfig", () => {
  it("derives host, hostname and mail from an origin", () => {
    expect(deriveSiteConfig(ALT_ORIGIN)).toEqual({
      origin: ALT_ORIGIN,
      host: ALT_HOST,
      hostname: ALT_HOSTNAME,
      emailDomain: ALT_HOSTNAME,
      supportEmail: `support@${ALT_HOSTNAME}`,
      privacyEmail: `support@${ALT_HOSTNAME}`,
      legalEmail: `support@${ALT_HOSTNAME}`,
      plusEmail: `support@${ALT_HOSTNAME}`,
    });
  });

  it("tolerates ONE trailing slash and returns the bare origin", () => {
    expect(deriveSiteConfig(`${ALT_ORIGIN}/`).origin).toBe(ALT_ORIGIN);
  });

  it("a staging origin keeps `stg.` in the host and drops it from the mail domain", () => {
    expect(deriveSiteConfig(stgOrigin(ALT_ORIGIN))).toEqual({
      origin: `https://stg.${ALT_HOST}`,
      host: `stg.${ALT_HOST}`,
      hostname: `stg.${ALT_HOSTNAME}`,
      emailDomain: ALT_HOSTNAME,
      supportEmail: `support@${ALT_HOSTNAME}`,
      privacyEmail: `support@${ALT_HOSTNAME}`,
      legalEmail: `support@${ALT_HOSTNAME}`,
      plusEmail: `support@${ALT_HOSTNAME}`,
    });
  });

  it("removes ONE leading `stg.` and only a leading one", () => {
    // [origin, the mail domain it must give], typed by hand from the rule "one leading `stg.` removed".
    const cases: Array<[string, string]> = [
      [`https://stg.stg.${ALT_HOST}`, `stg.${ALT_HOSTNAME}`], // one, not all
      [`https://www.stg.${ALT_HOST}`, `www.stg.${ALT_HOSTNAME}`], // not leading
      [`https://xstg.${ALT_HOST}`, `xstg.${ALT_HOSTNAME}`], // not the `stg.` label
      [`https://stg${ALT_HOST}`, `stg${ALT_HOSTNAME}`], // no dot after stg
    ];
    for (const [origin, domain] of cases) {
      expect(deriveSiteConfig(origin).emailDomain, origin).toBe(domain);
      expect(deriveSiteConfig(origin).supportEmail, origin).toBe(`support@${domain}`);
    }
    expect(cases).toHaveLength(4);
  });

  it("a port stays in host and leaves hostname and mail", () => {
    const local = deriveSiteConfig("http://localhost:3000");
    expect(local.origin).toBe("http://localhost:3000");
    expect(local.host).toBe("localhost:3000");
    expect(local.hostname).toBe("localhost");
    expect(local.emailDomain).toBe("localhost");
    expect(local.supportEmail).toBe("support@localhost");
    expect(local.plusEmail).toBe("support@localhost");

    const stg = deriveSiteConfig(`https://stg.${ALT_HOST}:8443`);
    expect(stg.host).toBe(`stg.${ALT_HOST}:8443`);
    expect(stg.hostname).toBe(`stg.${ALT_HOSTNAME}`);
    expect(stg.emailDomain).toBe(ALT_HOSTNAME);
    expect(stg.legalEmail).toBe(`support@${ALT_HOSTNAME}`);
  });

  it("a malformed origin (`seazn.club`, `not a url`) throws SiteOriginNotConfiguredError", () => {
    // A bare host, prose, an empty string, a path, upper case and a non-http scheme: the shapes parseSiteOrigin refuses.
    const bad = ["seazn.club", "not a url", "", `${ALT_ORIGIN}/path`, "HTTPS://ALT.EXAMPLE.TEST", "ftp://alt.example.test"];
    for (const origin of bad) {
      expect(() => deriveSiteConfig(origin), JSON.stringify(origin)).toThrow(SiteOriginNotConfiguredError);
    }
    expect(bad).toHaveLength(6);
  });
});

describe("siteConfig()", () => {
  it("reads the origin at call time, so a second call after the origin moved gives the new answer", () => {
    stubOrigin(ALT_ORIGIN);
    expect(siteConfig().host).toBe(ALT_HOST);
    expect(siteConfig().supportEmail).toBe(`support@${ALT_HOSTNAME}`);

    stubOrigin(stgOrigin(ALT_ORIGIN));
    expect(siteConfig().host).toBe(`stg.${ALT_HOST}`);
    expect(siteConfig().supportEmail).toBe(`support@${ALT_HOSTNAME}`);
  });

  it("throws the named error on a malformed origin variable", () => {
    stubOrigin("seazn.club");
    expect(() => siteConfig()).toThrow(SiteOriginNotConfiguredError);
  });
});

describe("module constants", () => {
  it("BRAND_NAME equals the English `app.name` in dictionaries/en/common.json", () => {
    expect(BRAND_NAME).toBe(englishAppName());
  });

  it("the module constants equal deriveSiteConfig(siteOrigin())", () => {
    const derived = deriveSiteConfig(siteOrigin());
    const pairs: Array<[string, string, string]> = [
      ["BRAND_NAME", BRAND_NAME, englishAppName()],
      ["SITE_HOST", SITE_HOST, derived.host],
      ["SITE_HOSTNAME", SITE_HOSTNAME, derived.hostname],
      ["EMAIL_DOMAIN", EMAIL_DOMAIN, derived.emailDomain],
      ["SUPPORT_EMAIL", SUPPORT_EMAIL, derived.supportEmail],
      ["PRIVACY_EMAIL", PRIVACY_EMAIL, derived.privacyEmail],
      ["LEGAL_EMAIL", LEGAL_EMAIL, derived.legalEmail],
      ["PLUS_EMAIL", PLUS_EMAIL, derived.plusEmail],
    ];
    let checked = 0;
    for (const [name, actual, expected] of pairs) {
      expect(actual, name).toBe(expected);
      checked++;
    }
    expect(checked).toBe(8);
    // A ninth constant added to the module with no pair above is an unchecked constant: the export list must be exactly these.
    const constants = Object.keys(siteConfigModule)
      .filter((k) => /^[A-Z][A-Z_]*$/.test(k))
      .sort();
    expect(constants).toEqual(pairs.map(([name]) => name).sort());
  });

  it("the constants are fixed at import from the origin of that moment", async () => {
    // A port, so that host and hostname differ and a constant read from the wrong field cannot pass.
    stubOrigin(`${stgOrigin(ALT_ORIGIN)}:8443`);
    vi.resetModules();
    const fresh = await import("@/lib/site-config");
    expect(fresh.SITE_HOST).toBe(`stg.${ALT_HOST}:8443`);
    expect(fresh.SITE_HOSTNAME).toBe(`stg.${ALT_HOSTNAME}`);
    expect(fresh.EMAIL_DOMAIN).toBe(ALT_HOSTNAME);
    expect(fresh.SUPPORT_EMAIL).toBe(`support@${ALT_HOSTNAME}`);
    expect(fresh.PRIVACY_EMAIL).toBe(`support@${ALT_HOSTNAME}`);
    expect(fresh.LEGAL_EMAIL).toBe(`support@${ALT_HOSTNAME}`);
    expect(fresh.PLUS_EMAIL).toBe(`support@${ALT_HOSTNAME}`);
  });
});

describe("site-config.ts source", () => {
  it("imports nothing but ./site-origin.ts", () => {
    // Strip-types safe (scripts/ import it under `node --experimental-strip-types`: relative `.ts` imports only). Server code
    // only: browser code reads site-origin.ts. Read with the TS parser, so a dynamic import, a re-export or a `require` counts
    // as an import too.
    const file = resolve(HERE, "../site-config.ts");
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const specs: string[] = [];
    const visit = (n: TS.Node): void => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteralLike(n.moduleSpecifier)) {
        specs.push(n.moduleSpecifier.text);
      } else if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(callee) && callee.text === "require";
        if (isImport || isRequire) {
          const arg = n.arguments[0];
          specs.push(arg && ts.isStringLiteralLike(arg) ? arg.text : "<non-literal>");
        }
      } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
        const e = n.moduleReference.expression;
        specs.push(ts.isStringLiteralLike(e) ? e.text : "<non-literal>");
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(specs).toEqual(["./site-origin.ts"]);
  });
});
