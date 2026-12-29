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
  /^apps\/web\/public\/blog-art\//,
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
  // A list of main's commits outgrows Node's 1 MiB default.
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).trim();

const succeeds = (dir: string, ...args: string[]): boolean => {
  try {
    git(dir, ...args);
    return true;
  } catch {
    return false;
  }
};

const parents = (repo: string, sha: string): number => git(repo, "rev-list", "--parents", "-n", "1", sha).split(" ").length - 1;

/** What changed between two commits. --no-renames: a move shows as a delete and an add, so both ends are checked. */
const changed = (repo: string, from: string, to: string): string[] =>
  git(repo, "diff", "--name-only", "--no-renames", from, to).split("\n").filter(Boolean);

/** Why `sha` may not be published onto `base`, or null. A merge commit stands for its whole pull request. */
function refusal(repo: string, sha: string, base: string, mainRef: string): string | null {
  if (!succeeds(repo, "merge-base", "--is-ancestor", sha, mainRef)) return `${sha} is not on main`;
  const picked = git(repo, "log", base, "--fixed-strings", `--grep=(cherry picked from commit ${sha})`, "--format=%H");
  if (picked !== "" || succeeds(repo, "merge-base", "--is-ancestor", sha, base)) return `${sha} is already live`;
  const bad = refusedPaths(changed(repo, `${sha}^1`, sha));
  return bad.length === 0 ? null : `${sha} touches files a blog publish may not ship: ${bad.join(", ")}`;
}

export interface LiveState {
  /** The full release the live tree was built from. */
  base: string;
  /** Commits on main already published on top of it, in the order they were applied. */
  published: string[];
}

/** What production runs, read from the tag `record` wrote; a full release has none and is its own base. */
export function liveState(repo: string, live: string): LiveState {
  const ref = `refs/tags/blog/${live}`;
  if (!succeeds(repo, "rev-parse", "--verify", "--quiet", ref)) {
    if (!succeeds(repo, "cat-file", "-e", `${live}^{commit}`)) {
      throw new Error(`cannot tell what is live: ${live} is not a commit here and has no tag blog/${live}`);
    }
    return { base: live, published: [] };
  }
  const lines = git(repo, "for-each-ref", "--format=%(contents)", ref).split("\n");
  const values = (key: string) => lines.filter((l) => l.startsWith(`${key} `)).map((l) => l.slice(key.length + 1));
  const base = values("base")[0];
  if (base === undefined) throw new Error(`cannot tell what is live: tag blog/${live} names no base`);
  return { base, published: values("pick") };
}

/**
 * Writes the record of a publish as a tag ON MAIN (`at`), never on the assembled commit: GitHub may refuse the workflow's
 * token a ref on old history whose workflow files differ from main's. Returns the tag's name.
 */
export function record(repo: string, at: string, head: string, { base, published }: LiveState): string {
  const tag = `blog/${head}`;
  git(repo, "tag", "-a", tag, at, "-m", [`base ${base}`, ...published.map((s) => `pick ${s}`)].join("\n"));
  return tag;
}

export interface AssembleOptions {
  repo: string;
  /** Where the new worktree goes; it must not exist. */
  tree: string;
  base: string;
  shas: string[];
  mainRef: string;
  /** Applied first, in this order: what is already live on top of `base`. */
  published?: string[];
}

export function assemble({ repo, tree, base, shas, mainRef, published = [] }: AssembleOptions): { head: string; picked: string[] } {
  const full = new Set(shas.map((s) => git(repo, "rev-parse", "--verify", `${s}^{commit}`)));
  for (const sha of full) {
    const why = published.includes(sha) ? `${sha} is already live` : refusal(repo, sha, base, mainRef);
    if (why !== null) throw new Error(why);
  }
  const added = git(repo, "rev-list", "--topo-order", "--reverse", `${base}..${mainRef}`).split("\n").filter((s) => full.has(s));
  const picked = [...published, ...added];
  git(repo, "worktree", "add", "--quiet", "--detach", resolve(tree), base);
  for (const sha of picked) {
    const mainline = parents(tree, sha) > 1 ? ["-m", "1"] : [];
    // Rename detection off: it would carry an edit of a moved file back onto the old, app path.
    if (!succeeds(tree, "-c", "merge.renames=false", "cherry-pick", "-x", ...mainline, sha)) {
      throw new Error(`conflict applying ${sha}: it builds on a change production does not have`);
    }
  }
  // The promise itself, checked on the result: per-commit checks cannot see what a pick lands on.
  const stray = refusedPaths(changed(tree, base, "HEAD"));
  if (stray.length > 0) throw new Error(`the assembled tree changes files a blog publish may not ship: ${stray.join(", ")}`);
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
    const live = liveSha(readFileSync(arg("image-json"), "utf8"));
    const state = liveState(repo, live);
    const { head, picked } = assemble({ repo, tree: arg("tree"), ...state, shas: parseShas(arg("shas")), mainRef: "HEAD" });
    // Local only: the workflow pushes it, and never on a dry run.
    record(repo, "HEAD", head, { base: state.base, published: picked });
    console.log(`live: ${live} (release ${state.base}, ${state.published.length} published since)`);
    for (const sha of picked) console.log(`+ ${git(repo, "log", "-1", "--format=%h %s", sha)}`);
    console.log(`publishing: ${head}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `head=${head}\n`);
  } catch (err) {
    console.error(`::error::${(err as Error).message}`);
    process.exit(1);
  }
}
