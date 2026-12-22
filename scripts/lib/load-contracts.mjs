// Loads the app's own TypeScript contracts (src/contracts) from a command-line script, so a report uses the very rules
// the app uses instead of a second copy of them. Uses the Vite that Vitest already installs; adds no dependency.
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** @param {string[]} files paths from the repository root, for example "src/contracts/menu-preview.ts" */
export async function loadContracts(files) {
  const require = createRequire(createRequire(import.meta.url).resolve("vitest/package.json"));
  const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
  const server = await createServer({ root, configFile: false, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true }, resolve: { alias: { "@": resolve(root, "src") } } });
  try {
    return Object.assign({}, ...(await Promise.all(files.map((f) => server.ssrLoadModule(`/${f}`)))));
  } finally {
    await server.close();
  }
}
