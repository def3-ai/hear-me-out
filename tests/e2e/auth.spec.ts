import { test, expect, newTestAccount } from "./fixtures";
import speakeasy from "speakeasy";
import { ADMIN } from "../support/storage";

test.describe("authentication", () => {
  test("registers, logs out, rejects a wrong password, and logs back in through /auth", { tag: "@cross-browser" }, async ({ page }) => {
    const account = newTestAccount("browser-auth");
    await page.goto("/auth");
    await page.getByTestId("button-switch-register").click();
    await page.getByTestId("input-first-name").fill("Browser");
    await page.getByTestId("input-last-name").fill("Tester");
    await page.getByTestId("input-email").fill(account.email);
    await page.getByTestId("input-password").fill(account.password);
    await page.getByTestId("button-submit-auth").click();
    await page.waitForURL("**/", { waitUntil: "load" });
    await expect.poll(async () => (await page.request.get("/api/auth/user")).status()).toBe(200);
    await page.request.post("/api/onboarding/complete");
    await page.goto("/profile");
    await expect(page.getByTestId("text-user-email")).toHaveText(account.email);
    await page.getByRole("button", { name: "Sign Out", exact: true }).click();
    await page.waitForURL("**/", { waitUntil: "load" });
    await expect.poll(async () => (await page.request.get("/api/auth/user")).status()).toBe(401);
    await page.goto("/auth");
    await page.getByTestId("input-email").fill(account.email);
    await page.getByTestId("input-password").fill("wrong-password");
    const rejectedLogin = page.waitForResponse(r => r.url().endsWith("/api/auth/login"));
    await page.getByTestId("button-submit-auth").click();
    expect((await rejectedLogin).status()).toBe(401);
    await expect(page.getByText("Sign In Failed", { exact: true })).toBeVisible();
    expect((await page.request.get("/api/auth/user")).status()).toBe(401);
    await page.getByTestId("input-password").fill(account.password);
    await page.getByTestId("button-submit-auth").click();
    await expect.poll(async () => (await page.request.get("/api/auth/user")).status()).toBe(200);
  });

  test("requires a valid second factor before creating an admin session", async ({ page }) => {
    await page.goto("/auth");
    await page.getByTestId("input-email").fill(ADMIN.email);
    await page.getByTestId("input-password").fill(ADMIN.password);
    await page.getByTestId("button-submit-auth").click();
    await expect(page.getByTestId("input-totp-code")).toBeVisible();
    expect((await page.request.get("/api/admin/users")).status()).toBe(401);
    await page.getByTestId("input-totp-code").fill("invalid");
    const rejected = await page.request.post("/api/auth/login", {
      data: { ...ADMIN, totpToken: "invalid" },
    });
    expect(rejected.status()).toBe(401);
    expect((await page.request.get("/api/auth/user")).status()).toBe(401);
    await page.getByTestId("input-totp-code").fill(
      speakeasy.totp({ secret: ADMIN.totpSecret, encoding: "base32" }),
    );
    await page.getByTestId("button-submit-totp").click();
    await expect.poll(async () => (await page.request.get("/api/admin/users")).status()).toBe(200);
    const user = await (await page.request.get("/api/auth/user")).json();
    expect(user.role).toBe("superAdmin");
    await page.request.post("/api/auth/logout");
    expect((await page.request.get("/api/admin/users")).status()).toBe(401);
  });

  test("renders /auth and supports register and forgot-password modes", async ({ page }) => {
    await page.goto("/auth");
    await expect(page.getByTestId("text-auth-title")).toHaveText("Welcome Back");
    await expect(page.getByTestId("input-email")).toBeVisible();
    await expect(page.getByTestId("input-password")).toBeVisible();

    await page.getByTestId("button-switch-register").click();
    await expect(page.getByTestId("text-auth-title")).toHaveText("Create Your Account");
    await expect(page.getByTestId("input-first-name")).toBeVisible();
    await expect(page.getByTestId("input-last-name")).toBeVisible();

    await page.getByTestId("button-switch-login").click();
    await page.getByTestId("button-forgot-password").click();
    await expect(page.getByTestId("text-auth-title")).toHaveText("Reset Your Password");
    await page.getByTestId("input-forgot-email").fill("unknown-account@example.test");
    await page.getByTestId("button-send-reset").click();
    await expect(page.getByTestId("text-forgot-success")).toBeVisible();
  });

  test("rejects unauthenticated and invalid credential API requests", async ({ request }) => {
    const headers = {
      "x-forwarded-for": `10.255.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`,
    };
    const protectedResponse = await request.get("/api/auth/user");
    expect(protectedResponse.status()).toBe(401);

    const missingFields = await request.post("/api/auth/login", {
      headers,
      data: { email: "", password: "" },
    });
    expect(missingFields.status()).toBe(400);

    const invalidCredentials = await request.post("/api/auth/login", {
      headers,
      data: {
        email: "nobody@example.test",
        password: "not-the-password",
      },
    });
    expect(invalidCredentials.status()).toBe(401);
  });
});