import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import react from "@vitejs/plugin-react";
import { setupAuth } from "../../server/replit_integrations/auth";
import { registerRoutes } from "../../server/routes";
import { getRecordingMediaTestStats } from "./recording-media";
import { installTestCheckout } from "./stripe";
import {
  armRecordingUsageBarrier,
  getTestBranding,
  seedAdmin,
  seedTestBranding,
  setRecordingQuotaTime,
  storage as testStorage,
} from "./storage";

await seedAdmin();
const app = express();
app.use(express.json({ limit: "40mb" }));
installTestCheckout(app);
app.post("/__test/recording-usage-barrier", (req, res) => {
  const { ownerId, participants } = req.body ?? {};
  if (typeof ownerId !== "string" || !ownerId || !Number.isInteger(participants) || participants < 2 || participants > 10) {
    return res.status(400).json({ message: "A quota owner and participant count from 2 to 10 are required" });
  }
  try {
    armRecordingUsageBarrier(ownerId, participants);
    return res.sendStatus(204);
  } catch {
    return res.status(409).json({ message: "A recording usage barrier is already armed" });
  }
});
app.put("/__test/recordings/:id/created-at", async (req, res) => {
  const recordingId = Number(req.params.id);
  const createdAt = new Date(req.body?.createdAt);
  if (!Number.isSafeInteger(recordingId) || recordingId <= 0 || !Number.isFinite(createdAt.getTime())) {
    return res.status(400).json({ message: "A recording ID and valid creation time are required" });
  }
  const recording = await testStorage.updateRecording(recordingId, { createdAt });
  if (!recording) return res.status(404).json({ message: "Recording not found" });
  return res.sendStatus(204);
});
app.put("/__test/recording-quota-time", (req, res) => {
  const ownerId = req.body?.ownerId;
  const nowValue = req.body?.now;
  const now = typeof nowValue === "string" ? new Date(nowValue) : null;
  if (typeof ownerId !== "string" || !ownerId || !now || !Number.isFinite(now.getTime())) {
    return res.status(400).json({ message: "A quota owner and valid test time are required" });
  }
  setRecordingQuotaTime(ownerId, now);
  return res.sendStatus(204);
});
app.delete("/__test/recording-quota-time", (req, res) => {
  const ownerId = req.body?.ownerId;
  if (typeof ownerId !== "string" || !ownerId) {
    return res.status(400).json({ message: "A quota owner is required" });
  }
  setRecordingQuotaTime(ownerId);
  return res.sendStatus(204);
});
app.get("/__test/recording-media-stats", (_req, res) => res.json(getRecordingMediaTestStats()));
app.get("/__test/branding", (_req, res) => res.json(getTestBranding()));
app.put("/__test/branding", (req, res) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ message: "Branding test data must be an object" });
  }
  seedTestBranding(req.body);
  return res.sendStatus(204);
});
app.delete("/__test/branding", (_req, res) => {
  seedTestBranding(null);
  return res.sendStatus(204);
});
const server = createServer(app);
await setupAuth(app);
await registerRoutes(server, app);
app.use("/api", (_req, res) => res.status(404).json({ message: "Unknown API route" }));
app.use((err: any, _req: any, res: any, _next: any) => {
  console.error(err);
  res.status(500).json({ message: err.message });
});
const root = process.cwd();
const vite = await createViteServer({
  configFile: false, root: path.join(root, "client"), plugins: [react()],
  resolve: { alias: {
    "@": path.join(root, "client/src"), "@shared": path.join(root, "shared"),
  } },
  server: { middlewareMode: true, allowedHosts: true, hmr: false },
  appType: "custom",
});
app.use(vite.middlewares);
app.get("/{*path}", async (req, res) => {
  const html = await readFile(path.join(root, "client/index.html"), "utf8");
  res.type("html").send(await vite.transformIndexHtml(req.originalUrl, html));
});
server.listen(5117, "127.0.0.1", () => console.log("Isolated integration server ready on 5117"));
process.on("SIGTERM", () => { server.close(); void vite.close().then(() => process.exit(0)); });
