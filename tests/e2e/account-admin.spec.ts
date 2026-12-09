import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import speakeasy from "speakeasy";
import { test, expect, registerAccount, seedAudioRecording, waitForProcessing } from "./fixtures";
import { ADMIN } from "../support/storage";

test("exports only the owner's data and media through the browser as a one-time ZIP", async ({ page, browser }) => {
  const account = await registerAccount(page);
  const recording = await seedAudioRecording(page, "Exported memory");
  await waitForProcessing(page, recording.id);
  const other = await browser.newPage();
  await registerAccount(other);
  const privateRecording = await seedAudioRecording(other, "Another person's private memory");
  await waitForProcessing(other, privateRecording.id);
  await page.goto("/profile");
  const exportResponse = page.waitForResponse(r => r.url().endsWith("/api/account/export/request"));
  await page.getByTestId("button-export-data").click();
  const response = await exportResponse;
  expect(response.status()).toBe(202);
  const { token } = await response.json();
  await expect(page.getByTestId("link-download-export")).toBeVisible();
  for (const url of [`/api/account/export/status/${token}`, `/api/account/export/download/${token}`]) {
    expect((await other.request.get(url)).status()).toBe(403);
  }
  const downloaded = page.waitForEvent("download");
  await page.getByTestId("link-download-export").click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/^my-memories-export-.*\.zip$/);
  const zip = await JSZip.loadAsync(await readFile((await download.path())!));
  const metadata = JSON.parse(await zip.file("metadata.json")!.async("string"));
  expect(metadata.user.email).toBe(account.email);
  expect(metadata.user).not.toHaveProperty("password");
  expect(metadata.user).not.toHaveProperty("totpSecret");
  expect(metadata.recordings.map((r: { id: number }) => r.id)).toEqual([recording.id]);
  expect(metadata.recordings[0]).not.toHaveProperty("audioData");
  expect(zip.file(`media/recording-${privateRecording.id}.webm`)).toBeNull();
  expect(await zip.file(`media/recording-${recording.id}.webm`)!.async("string")).toBe("e2e-audio-payload");
  expect((await page.request.get(`/api/account/export/download/${token}`)).status()).toBe(404);
  await other.close();
});

test("requires confirmation, schedules seven-day deletion, and cancels without deleting recordings", async ({ page }) => {
  await registerAccount(page);
  const recording = await seedAudioRecording(page);
  await waitForProcessing(page, recording.id);
  await page.goto("/profile");
  await page.getByTestId("button-delete-account").click();
  await expect(page.getByRole("alertdialog")).toContainText("7 days");
  await page.getByRole("button", { name: "Keep My Account", exact: true }).click();
  expect((await (await page.request.get("/api/account/deletion-status")).json()).deletionScheduledAt).toBeNull();
  await page.getByTestId("button-delete-account").click();
  const started = Date.now();
  await page.getByTestId("button-confirm-delete").click();
  await expect(page.getByTestId("button-cancel-deletion")).toBeVisible();
  const scheduled = await (await page.request.get("/api/account/deletion-status")).json();
  const grace = new Date(scheduled.deletionScheduledAt).getTime() - started;
  expect(grace).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000);
  expect(grace).toBeLessThan(7 * 24 * 60 * 60 * 1000 + 15_000);
  expect((await page.request.get(`/api/recordings/${recording.id}`)).status()).toBe(200);
  await page.getByTestId("button-cancel-deletion").click();
  await expect(page.getByTestId("button-delete-account")).toBeVisible();
  expect((await (await page.request.get("/api/account/deletion-status")).json()).deletionScheduledAt).toBeNull();
  expect((await page.request.get(`/api/recordings/${recording.id}`)).status()).toBe(200);
});

test("requires authentication for every account operation", async ({ request }) => {
  for (const url of ["/api/account/export/request", "/api/account/schedule-deletion", "/api/account/cancel-deletion"]) {
    expect((await request.post(url)).status(), url).toBe(401);
  }
  for (const url of ["/api/account/deletion-status", "/api/account/export/status/fake",
    "/api/account/export/download/fake", "/api/account/export"]) {
    expect((await request.get(url)).status(), url).toBe(401);
  }
});

test("denies admin pages and read/write APIs to anonymous and ordinary users", async ({ page, request }) => {
  for (const url of ["/api/admin/users", "/api/admin/agents/runs", "/api/admin/audit-log"]) {
    expect((await request.get(url)).status()).toBe(401);
  }
  await registerAccount(page);
  const user = await (await page.request.get("/api/auth/user")).json();
  for (const url of ["/api/admin/users", "/api/admin/agents/runs", "/api/admin/audit-log"]) {
    expect((await page.request.get(url)).status()).toBe(403);
  }
  expect((await page.request.patch(`/api/admin/users/${user.id}/role`, {
    data: { role: "superAdmin" },
  })).status()).toBe(403);
  expect((await page.request.put("/api/branding", { data: { tagline: "Unauthorized" } })).status()).toBe(403);
  expect((await (await page.request.get("/api/auth/user")).json()).role).toBe("user");
  await page.goto("/admin");
  await expect(page.getByTestId("text-access-denied")).toBeVisible();
  await expect(page.getByText("Super admin privileges are required.")).toBeVisible();
});

test("allows admin management and rechecks role changes on an existing session", async ({ page, browser }) => {
  await registerAccount(page);
  const user = await (await page.request.get("/api/auth/user")).json();
  const admin = await browser.newPage();
  expect((await admin.request.post("/api/auth/login", { data: {
    email: ADMIN.email, password: ADMIN.password,
    totpToken: speakeasy.totp({ secret: ADMIN.totpSecret, encoding: "base32" }),
  } })).status()).toBe(200);
  expect((await admin.request.get("/api/admin/users")).status()).toBe(200);
  expect((await admin.request.patch(`/api/admin/users/${user.id}/role`, { data: { role: "root" } })).status()).toBe(400);
  expect((await admin.request.patch(`/api/admin/users/${user.id}/role`, { data: { role: "superAdmin" } })).status()).toBe(200);
  expect((await page.request.get("/api/admin/users")).status()).toBe(200);
  expect((await admin.request.patch(`/api/admin/users/${user.id}/role`, { data: { role: "user" } })).status()).toBe(200);
  expect((await page.request.get("/api/admin/users")).status()).toBe(403);
  await admin.close();
});
