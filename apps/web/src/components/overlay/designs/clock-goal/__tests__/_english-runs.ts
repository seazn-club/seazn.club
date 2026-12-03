// The R62 locale sweep's ENGLISH-RUN check (`src/app/admin/overlay-gallery/__tests__/overlay-locale-sweep.test.tsx`), for a design's
// own frames: the same tokenizer on both sides, the same forbidden runs, so a slab that draws an English word in es / fr / nl is
// refused by name here, before G4b puts the design in the gallery the sweep reads. Mirrors that file's `wordsOf` / `runsOf` /
// `forbiddenIn` one for one (they are private to it; a change to its rule is a change to this file).
//
// An English run is forbidden in a locale when its dictionary words that key DIFFERENTLY from English (public + ui namespaces), less
// every run the locale itself writes as whole words anywhere in its own values (fr writes "Toss" inside "Toss en attente").
//
// Leading underscore = helper, not a suite.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DICT = join(dirname(fileURLToPath(import.meta.url)), "../../../../../dictionaries");
const NAMESPACES = ["public", "ui"] as const;
const merged = (locale: string): Record<string, string> =>
  Object.assign({}, ...NAMESPACES.map((ns) => JSON.parse(readFileSync(join(DICT, locale, `${ns}.json`), "utf8"))));

const LETTERS = /\p{L}/gu;
/** A word's edge punctuation and symbols: "time:", "(Penalty)" and "runs." are the words "time", "Penalty" and "runs". */
const EDGE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
export const wordsOf = (text: string): string[] =>
  text
    .split(/\s+/)
    .map((w) => w.replace(EDGE, "").toLowerCase())
    .filter((w) => w !== "");
const runsOf = (value: string): string[] =>
  value
    .split(/\{[^}]*\}/)
    .map((run) => wordsOf(run).join(" "))
    .filter((run) => (run.match(LETTERS) ?? []).length >= 2);

/** The English runs a `locale` render must not show. */
export function forbiddenIn(locale: string): Set<string> {
  const en = merged("en");
  const own = merged(locale);
  const out = new Set<string>();
  for (const [key, value] of Object.entries(en)) {
    if (own[key] === value) continue;
    for (const run of runsOf(value)) out.add(run);
  }
  const longest = Math.max(1, ...[...out].map((run) => run.split(" ").length));
  for (const run of Object.values(own).flatMap(runsOf)) {
    const words = run.split(" ");
    for (let i = 0; i < words.length; i++) {
      let span = "";
      for (let j = i; j < Math.min(words.length, i + longest); j++) {
        span = j === i ? words[j]! : `${span} ${words[j]}`;
        out.delete(span);
      }
    }
  }
  return out;
}

/** The forbidden runs found in `texts` (each text with the made-up `names` lifted first, as the sweep lifts its fixture's), and how
 *  many texts were scanned. */
export function englishRunsIn(texts: readonly string[], forbidden: ReadonlySet<string>, names: readonly string[]): { hits: string[]; scanned: number } {
  const longest = Math.max(1, ...[...forbidden].map((run) => run.split(" ").length));
  const lift = [...names].sort((a, b) => b.length - a.length);
  const hits: string[] = [];
  let scanned = 0;
  for (const raw of texts) {
    let text = raw;
    for (const name of lift) text = text.split(name).join(" ");
    const words = wordsOf(text);
    scanned++;
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j <= Math.min(words.length, i + longest); j++) {
        const run = words.slice(i, j).join(" ");
        if (forbidden.has(run)) hits.push(`"${run}" in "${raw.slice(0, 80)}"`);
      }
    }
  }
  return { hits: [...new Set(hits)], scanned };
}
