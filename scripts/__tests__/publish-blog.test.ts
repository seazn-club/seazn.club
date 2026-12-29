// "Publish blog" puts chosen blog commits on top of the commit production runs now
// (docs/superpowers/specs/2026-12-29-publish-blog-design.md). The promise held here: nothing but those commits, and nothing
// in them but blog files, reaches the tree that gets built. Every assemble test runs real git in a temporary repository.
//
// Single-sport reason: no sport is involved; this is the release path.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { assemble, liveSha, liveState, parseShas, record, refusedPaths } from "../publish-blog.ts";

const BLOG = "apps/web/content/blog/b.md";

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

function commit(dir: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", `change ${Object.keys(files).join(" ")}`);
  return git(dir, "rev-parse", "HEAD");
}

/** A repository on `main` whose one commit is what production runs, and a path for the assembled tree. */
function repo() {
  const root = mkdtempSync(join(tmpdir(), "publish-blog-"));
  const dir = join(root, "repo");
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@example.invalid");
  git(dir, "config", "commit.gpgsign", "false");
  const base = commit(dir, { "apps/web/content/blog/a.md": "a\n" });
  return { dir, base, tree: join(root, "site"), tree2: join(root, "site2") };
}

describe("refusedPaths", () => {
  it("allows the four blog locations and refuses everything else", () => {
    const ok = [
      BLOG,
      "apps/web/public/help/blog/b-1.webp",
      "apps/web/public/blog-art/b.svg",
      "apps/web/src/blog/art.ts",
      "apps/web/src/server/__tests__/blog-tree.test.ts",
    ];
    const bad = [
      "apps/web/content/help/x.md",
      "apps/web/src/server/blog-content.ts",
      "apps/web/src/blogger/x.ts",
      "db/migration/V1__x.sql",
      "fly.toml",
    ];
    expect(refusedPaths(ok)).toEqual([]);
    expect(refusedPaths(bad)).toEqual(bad);
  });
});

describe("liveSha", () => {
  const sha = "788bd9d90644466e725ff73c944b9601409ccd20";
  it("returns the one tag every machine runs", () => {
    expect(liveSha(JSON.stringify([{ Tag: sha }, { Tag: sha }]))).toBe(sha);
  });
  it.each([
    ["no machines", "[]"],
    ["two images", JSON.stringify([{ Tag: sha }, { Tag: sha.replace(/^7/, "8") }])],
    ["a tag that is not a commit", JSON.stringify([{ Tag: "latest" }])],
  ])("stops on %s", (_, json) => {
    expect(() => liveSha(json)).toThrow();
  });
});

describe("parseShas", () => {
  it("splits on spaces and commas", () => {
    expect(parseShas(" abc1234, def5678\n")).toEqual(["abc1234", "def5678"]);
  });
  it.each(["", "  ,", "main", "abc123"])("refuses %j", (input) => {
    expect(() => parseShas(input)).toThrow();
  });
});

// Real git, one process per call: slower than vitest's 5 s default on a busy machine.
const GIT = { timeout: 30_000 };

describe("assemble", GIT, () => {
  it("applies short SHAs oldest first onto base, leaving unnamed commits out", () => {
    const { dir, base, tree } = repo();
    const first = commit(dir, { [BLOG]: "one\n" });
    commit(dir, { "apps/web/src/app.ts": "unreleased\n" });
    const second = commit(dir, { [BLOG]: "one\ntwo\n" });
    const out = assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [second.slice(0, 9), first.slice(0, 9)] });
    expect(out.picked).toEqual([first, second]);
    expect(out.head).toBe(git(tree, "rev-parse", "HEAD"));
    expect(readFileSync(join(tree, BLOG), "utf8")).toBe("one\ntwo\n");
    expect(existsSync(join(tree, "apps/web/src/app.ts"))).toBe(false);
  });

  it("refuses a commit that carries app code", () => {
    const { dir, base, tree } = repo();
    const sha = commit(dir, { [BLOG]: "x\n", "apps/web/src/app.ts": "y\n" });
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("apps/web/src/app.ts");
    expect(existsSync(tree)).toBe(false);
  });

  it("refuses a rename out of a blog folder", () => {
    const { dir, base, tree } = repo();
    mkdirSync(join(dir, "apps/web/content/help"), { recursive: true });
    git(dir, "mv", "apps/web/content/blog/a.md", "apps/web/content/help/a.md");
    git(dir, "commit", "-qm", "move");
    const sha = git(dir, "rev-parse", "HEAD");
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("apps/web/content/help/a.md");
  });

  it("refuses a commit that is not on main", () => {
    const { dir, base, tree } = repo();
    git(dir, "checkout", "-qb", "side");
    const sha = commit(dir, { [BLOG]: "x\n" });
    git(dir, "checkout", "-q", "main");
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("is not on main");
  });

  // main takes pull requests as merge commits, so that SHA is the one an owner has to hand.
  it("takes a pull request's merge commit as the whole pull request", () => {
    const { dir, base, tree } = repo();
    git(dir, "checkout", "-qb", "side");
    commit(dir, { [BLOG]: "x\n" });
    commit(dir, { "apps/web/content/blog/c.md": "c\n" });
    git(dir, "checkout", "-q", "main");
    commit(dir, { "apps/web/src/app.ts": "unreleased\n" });
    git(dir, "merge", "-q", "--no-ff", "-m", "merge", "side");
    const sha = git(dir, "rev-parse", "HEAD");
    const out = assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] });
    expect(out.picked).toEqual([sha]);
    expect(readFileSync(join(tree, BLOG), "utf8")).toBe("x\n");
    expect(existsSync(join(tree, "apps/web/content/blog/c.md"))).toBe(true);
    expect(existsSync(join(tree, "apps/web/src/app.ts"))).toBe(false);
  });

  it("refuses a merge commit that brings app code", () => {
    const { dir, base, tree } = repo();
    git(dir, "checkout", "-qb", "side");
    commit(dir, { [BLOG]: "x\n", "apps/web/src/app.ts": "y\n" });
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "-m", "merge", "side");
    const sha = git(dir, "rev-parse", "HEAD");
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("apps/web/src/app.ts");
  });

  // cherry-pick follows renames: an edit to a file that main moved INTO a blog folder would land on its old, app path.
  it("never changes an app file through an unreleased rename into a blog folder", () => {
    const { dir, tree } = repo();
    const base = commit(dir, { "apps/web/src/components/card.tsx": "one\ntwo\nthree\nfour\nfive\n" });
    mkdirSync(join(dir, "apps/web/src/blog"), { recursive: true });
    git(dir, "mv", "apps/web/src/components/card.tsx", "apps/web/src/blog/card.tsx");
    git(dir, "commit", "-qm", "unreleased move");
    const sha = commit(dir, { "apps/web/src/blog/card.tsx": "one\ntwo\nthree\nfour\nfive\nsix\n" });
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] })).toThrow("conflict applying");
    expect(readFileSync(join(tree, "apps/web/src/components/card.tsx"), "utf8")).not.toContain("six");
  });

  it("refuses a commit already live, by ancestry and by an earlier pick", () => {
    const { dir, base, tree, tree2 } = repo();
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [base] })).toThrow("is already live");
    commit(dir, { "apps/web/src/app.ts": "unreleased\n" });
    const sha = commit(dir, { [BLOG]: "x\n" });
    const out = assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [sha] });
    expect(out.head).not.toBe(sha);
    expect(() => assemble({ repo: dir, tree: tree2, base: out.head, mainRef: "HEAD", shas: [sha] })).toThrow("is already live");
  });

  it("stops on a conflict", () => {
    const { dir, base, tree } = repo();
    commit(dir, { [BLOG]: "one\n" });
    const second = commit(dir, { [BLOG]: "two\n" });
    expect(() => assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [second] })).toThrow("conflict applying");
  });
});

// GitHub may refuse the workflow token a ref on old history whose workflow files differ from main's, so what was
// published is recorded in an annotated tag ON MAIN and the next publish rebuilds from it.
describe("the publish record", GIT, () => {
  it("takes a full release, which has no record, as the base", () => {
    const { dir, base } = repo();
    expect(liveState(dir, base)).toEqual({ base, published: [] });
  });

  it("stops on a live commit that is neither recorded nor in the repository", () => {
    const { dir } = repo();
    expect(() => liveState(dir, "0".repeat(40))).toThrow("cannot tell what is live");
  });

  it("keeps earlier posts on the next publish, and refuses to publish one twice", () => {
    const { dir, base, tree, tree2 } = repo();
    commit(dir, { "apps/web/src/app.ts": "unreleased\n" });
    const first = commit(dir, { "apps/web/content/blog/one.md": "1\n" });
    const out = assemble({ repo: dir, tree, base, mainRef: "HEAD", shas: [first] });
    const tag = record(dir, "HEAD", out.head, { base, published: out.picked });
    expect(tag).toBe(`blog/${out.head}`);
    expect(git(dir, "rev-parse", `${tag}^{commit}`)).toBe(git(dir, "rev-parse", "HEAD"));

    const second = commit(dir, { "apps/web/content/blog/two.md": "2\n" });
    const state = liveState(dir, out.head);
    expect(state).toEqual({ base, published: [first] });
    const next = assemble({ repo: dir, tree: tree2, ...state, mainRef: "HEAD", shas: [second] });
    expect(next.picked).toEqual([first, second]);
    expect(existsSync(join(tree2, "apps/web/content/blog/one.md"))).toBe(true);
    expect(existsSync(join(tree2, "apps/web/content/blog/two.md"))).toBe(true);
    expect(() => assemble({ repo: dir, tree: `${tree2}x`, ...state, mainRef: "HEAD", shas: [first] })).toThrow("is already live");
  });
});
