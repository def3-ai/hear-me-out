import { build } from "esbuild";
import { spawn } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const replacements = new Map([
  ["server/storage", "storage.ts"],
  ["server/replit_integrations/auth/storage", "storage.ts"],
  ["server/db", "storage.ts"],
  ["server/lib/email", "services.ts"],
  ["server/replit_integrations/audio/client", "services.ts"],
  ["server/replit_integrations/chat", "services.ts"],
  ["server/agents/orchestrator", "services.ts"],
  ["server/stripeClient", "stripe.ts"],
  ["server/recording-media", "recording-media.ts"],
]);
await build({
  entryPoints: ["tests/support/server.ts"],
  outfile: "generated-artifacts/e2e/server.mjs", bundle: true,
  platform: "node", format: "esm", packages: "external", sourcemap: "inline",
  plugins: [{ name: "test-boundaries", setup(build) {
    build.onResolve({ filter: /.*/ }, args => {
      const modules = {
        openai: "services.ts",
        "connect-pg-simple": "session.ts",
      };
      if (modules[args.path]) return { path: path.join(root, "tests/support", modules[args.path]) };
      if (!args.path.startsWith(".")) return;
      const resolved = path.relative(root, path.resolve(args.resolveDir, args.path)).replace(/\\/g, "/");
      const replacement = replacements.get(resolved);
      if (replacement) return { path: path.join(root, "tests/support", replacement) };
    });
  } }],
});
// Explicit allowlist: no inherited production/development credentials, DB or mail settings.
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "development",
  SESSION_SECRET: "public-synthetic-test-session-secret-not-for-deployment",
  AI_INTEGRATIONS_OPENAI_API_KEY: "synthetic-ai-key",
};
const child = spawn(process.execPath, ["generated-artifacts/e2e/server.mjs"], { env, stdio: "inherit" });
process.on("SIGTERM", () => child.kill("SIGTERM"));
process.on("SIGINT", () => child.kill("SIGINT"));
child.on("exit", code => process.exit(code ?? 1));
