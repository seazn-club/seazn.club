// Builds the tree "Publish blog" deploys: the commit production runs now, plus the named blog commits, and nothing else
// (docs/superpowers/specs/2026-12-29-publish-blog-design.md). .github/workflows/publish-blog.yml runs it from a checkout
// of main:
//
//     node --experimental-strip-types scripts/publish-blog.ts --tree <dir> --image-json <file> --shas "<list>"
//
// <file> is `flyctl image show --app seazn-club-prod --json`. Whole commits are picked, never "the blog folder as main
// has it": a feature PR edits blog text for work that is not released yet. scripts/__tests__/publish-blog.test.ts.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isMainModule } from "./lib/main-module.ts";

/** The only files a published commit may touch. */
const BLOG_PATHS: readonly RegExp[] = [
  /^apps\/web\/content\/blog\//,
  /^apps\/web\/public\/help\/blog\//,
  /^apps\/web\/src\/blog\//,
  /^apps\/web\/src\/(?:.+\/)?__tests__\/blog[^/]*$/,
];

export function refusedPaths(paths: string[]): string[] {
  return paths.filter((p) => !BLOG_PATHS.some((re) => re.test(p)));
}

/** The commit every production machine runs: prod.yml and publish-blog.yml both tag the image with it. */
export function liveSha(imageShowJson: string): string {
  const machines = JSON.parse(imageShowJson) as { Tag?: string }[];
  const tags = [...new Set(machines.map((m) => m.Tag ?? ""))];
  if (tags.length !== 1 || !/^[0-9a-f]{40}$/.test(tags[0])) {
    throw new Error(`cannot tell what is live: machine image tags are [${tags.join(", ")}]; finish or redo the last deploy`);
  }
  return tags[0];
}

export function parseShas(input: string): string[] {
  const shas = input.split(/[\s,]+/).filter(Boolean);
  if (shas.length === 0) throw new Error("no commit SHAs given");
  for (const s of shas) if (!/^[0-9a-f]{7,40}$/.test(s)) throw new Error(`'${s}' is not a commit SHA`);
  return shas;
}

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const succeeds = (dir: string, ...args: string[]): boolean => {
  try {
    git(dir, ...args);
    return true;
  } catch {
    return false;
  }
};

/** Why `sha` may not be published onto `base`, or null. */
function refusal(repo: string, sha: string, base: string, mainRef: string): string | null {
  if (!succeeds(repo, "merge-base", "--is-ancestor", sha, mainRef)) return `${sha} is not on main`;
  if (git(repo, "rev-list", "--parents", "-n", "1", sha).split(" ").length > 2) return `${sha} is a merge commit`;
  const picked = git(repo, "log", base, "--fixed-strings", `--grep=(cherry picked from commit ${sha})`, "--format=%H");
  if (picked !== "" || succeeds(repo, "merge-base", "--is-ancestor", sha, base)) return `${sha} is already live`;
  // --no-renames: a move shows as a delete and an add, so both ends are checked.
  const paths = git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", sha).split("\n").filter(Boolean);
  const bad = refusedPaths(paths);
  return bad.length === 0 ? null : `${sha} touches files a blog publish may not ship: ${bad.join(", ")}`;
}

export interface AssembleOptions {
  repo: string;
  /** Where the new worktree goes; it must not exist. */
  tree: string;
  base: string;
  shas: string[];
  mainRef: string;
}

export function assemble({ repo, tree, base, shas, mainRef }: AssembleOptions): { head: string; picked: string[] } {
  const full = new Set(shas.map((s) => git(repo, "rev-parse", "--verify", `${s}^{commit}`)));
  for (const sha of full) {
    const why = refusal(repo, sha, base, mainRef);
    if (why !== null) throw new Error(why);
  }
  const picked = git(repo, "rev-list", "--topo-order", "--reverse", mainRef).split("\n").filter((s) => full.has(s));
  git(repo, "worktree", "add", "--quiet", "--detach", resolve(tree), base);
  for (const sha of picked) {
    if (!succeeds(tree, "cherry-pick", "-x", sha)) {
      throw new Error(`conflict applying ${sha}: it builds on a change production does not have`);
    }
  }
  return { head: git(tree, "rev-parse", "HEAD"), picked };
}

function arg(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i === -1 ? undefined : process.argv[i + 1];
  if (value === undefined) throw new Error(`--${name} is required`);
  return value;
}

if (isMainModule(import.meta.url)) {
  try {
    const repo = process.cwd();
    const base = liveSha(readFileSync(arg("image-json"), "utf8"));
    const { head, picked } = assemble({ repo, tree: arg("tree"), base, shas: parseShas(arg("shas")), mainRef: "HEAD" });
    console.log(`live: ${base}`);
    for (const sha of picked) console.log(`+ ${git(repo, "log", "-1", "--format=%h %s", sha)}`);
    console.log(`publishing: ${head}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `head=${head}\nbase=${base}\n`);
  } catch (err) {
    console.error(`::error::${(err as Error).message}`);
    process.exit(1);
  }
}
