// Starts the cricket design harness: an in-process vite dev server rooted at `apps/web`, serving `main.tsx`, which draws
// the real `CRICKET_DESIGN` on a bare canvas. No Next build, no app server, no database — so the spec runs in any
// Playwright project (CI's `parallel` included) without the globalSetup's server.
//
// The same server also loads the spec's NODE-side helpers (`load`): the frames are built by the loader's own steps
// (`designs/cricket/__tests__/_cricket-frame.ts`), which reach `server-only` modules and the `@/` alias — neither of which
// Playwright's own TypeScript loader resolves. Vite's SSR loader does, with the same two aliases vitest uses.
//
// `vite` is not a dependency of this workspace (pnpm's strict linker exposes only what a package.json names), but
// `vitest` is, and re-exports vite's `createServer` as `createViteServer` — the same vite the unit suite runs on.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { createViteServer } from "vitest/node";

const HERE = dirname(fileURLToPath(import.meta.url));
/** `apps/web`: the dev server's root, so `/src`, `/assets/fonts` and this folder are all servable. */
export const WEB_ROOT = join(HERE, "../../..");
export const SRC = join(WEB_ROOT, "src");
const PAGE = "/e2e/harness/cricket-design/index.html";

export interface Harness {
  url: string;
  /** Loads a module under `apps/web` (a root-relative path, `/src/...`) through vite's SSR transform. */
  load: <T>(path: string) => Promise<T>;
  close: () => Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  // A private dependency cache per server: Playwright workers each start one, and two vite servers optimising into the same
  // `node_modules/.vite` at once race on its metadata. The page's only bare imports are react's, so a cold cache is quick.
  const cacheDir = mkdtempSync(join(tmpdir(), "cricket-harness-"));
  const server = await createViteServer({
    cacheDir,
    root: WEB_ROOT,
    // The app's own vite-shaped files are for the unit suite and Next; this server is the harness's alone.
    configFile: false,
    logLevel: "error",
    clearScreen: false,
    appType: "spa",
    resolve: {
      alias: {
        "@": SRC,
        // `server-only` is a Next build-time marker, absent outside Next; the unit suite's own no-op stub stands in.
        "server-only": join(WEB_ROOT, "vitest.stubs/server-only.ts"),
      },
    },
    // The page is a probe, never an app: no reload mid-run when a source file is being edited (the design is under
    // active work while its rows run), no HMR socket, no file watcher.
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
    // `process.env.NODE_ENV` is read by `lib/i18n-runtime.ts`; the browser has no `process`.
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    // The app's postcss config is tailwind's; this page has no utility classes, and a config search would run tailwind
    // over the design's plain CSS.
    css: { postcss: { plugins: [] } },
    // `jsx: react-jsx` in the app's tsconfig; spelled out because the harness reads no tsconfig.
    oxc: { jsx: { runtime: "automatic" } },
    optimizeDeps: { entries: [join(HERE, "main.tsx")] },
  });
  await server.listen();
  const addr = server.httpServer?.address() as AddressInfo | string | null | undefined;
  if (addr === null || addr === undefined || typeof addr === "string") {
    await server.close();
    rmSync(cacheDir, { recursive: true, force: true });
    throw new Error("harness: the dev server has no TCP address");
  }
  return {
    url: `http://127.0.0.1:${addr.port}${PAGE}`,
    load: <T>(path: string) => server.ssrLoadModule(path) as Promise<T>,
    close: async () => {
      await server.close();
      rmSync(cacheDir, { recursive: true, force: true });
    },
  };
}
