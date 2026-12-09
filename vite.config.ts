import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

function googleTrackingPlugin() {
  return {
    name: "google-tracking-conditional",
    transformIndexHtml(html: string) {
      const gtmId = process.env.VITE_GTM_ID || "";
      const gaId = process.env.VITE_GA_MEASUREMENT_ID || "";
      const gscToken = process.env.VITE_GSC_VERIFICATION || "";

      if (!gtmId) {
        html = html.replace(
          /<!-- GTM_NOSCRIPT_START -->[\s\S]*?<!-- GTM_NOSCRIPT_END -->/,
          ""
        );
      }

      if (!gscToken) {
        html = html.replace(
          /<!-- GSC_VERIFICATION_START -->[\s\S]*?<!-- GSC_VERIFICATION_END -->/,
          ""
        );
      }

      return html
        .replace(/__VITE_GTM_ID__/g, gtmId)
        .replace(/__VITE_GA_ID__/g, gaId)
        .replace(/__VITE_GSC_TOKEN__/g, gscToken);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    runtimeErrorOverlay(),
    googleTrackingPlugin(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
