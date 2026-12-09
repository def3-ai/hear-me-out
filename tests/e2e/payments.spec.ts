import { test, expect, registerAccount } from "./fixtures";

test("keeps checkout and verification behind authentication and rejects retired PayPal routes", async ({ request }) => {
  expect((await request.post("/api/stripe/checkout", { data: { product: "premium_monthly" } })).status()).toBe(401);
  expect((await request.get("/api/stripe/checkout-session/cs_test_fake")).status()).toBe(401);
  // PayPal was removed on main. Guard against accidentally restoring a direct
  // legacy activation bypass, rather than resurrecting its obsolete checkout.
  for (const url of ["/api/paypal/order", "/api/subscription/activate",
    "/api/subscription/annual/activate", "/api/subscription/video/activate"]) {
    expect((await request.post(url, { data: { paypalOrderId: "fake" } })).status()).toBe(404);
  }
});

test("keeps Stripe payment actions retryable while background setup is unavailable", async ({ page }) => {
  await registerAccount(page);
  const existingSession = await page.request.post("/api/stripe/checkout", {
    data: { product: "premium_monthly" },
  });
  expect(existingSession.status()).toBe(200);
  const { sessionId } = await existingSession.json();

  const setReadiness = (ready: boolean) =>
    page.request.post("/__checkout/test/stripe-readiness", { data: { ready } });

  expect((await setReadiness(false)).status()).toBe(204);
  try {
    const checkout = await page.request.post("/api/stripe/checkout", {
      data: { product: "premium_monthly" },
    });
    expect(checkout.status()).toBe(503);
    expect(await checkout.json()).toEqual({
      message: "Payments are temporarily unavailable while the Stripe connection is being set up. Please try again shortly.",
    });

    const verify = await page.request.get(`/api/stripe/checkout-session/${sessionId}`);
    expect(verify.status()).toBe(503);
  } finally {
    expect((await setReadiness(true)).status()).toBe(204);
  }

  expect((await page.request.post("/api/stripe/checkout", {
    data: { product: "premium_monthly" },
  })).status()).toBe(200);
  expect((await page.request.get(`/api/stripe/checkout-session/${sessionId}`)).status()).toBe(200);
});

for (const cycle of ["monthly", "annual"] as const) {
  test(`profile ${cycle} checkout returns to pricing and activates Premium`, async ({ page }) => {
    await registerAccount(page);
    await page.goto("/profile");
    await page.getByTestId(`button-profile-billing-${cycle}`).click();
    const created = page.waitForResponse(r => r.url().endsWith("/api/stripe/checkout"));
    await page.getByTestId("button-stripe-checkout").click();
    const response = await created;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().product).toBe(`premium_${cycle}`);
    await expect(page.getByRole("heading", { name: "Synthetic Stripe checkout" })).toBeVisible();
    const verified = page.waitForResponse(r => r.url().includes("/api/stripe/checkout-session/"));
    await page.getByRole("button", { name: "Complete test payment" }).click();
    expect((await verified).status()).toBe(200);
    await expect(page.getByText("Payment received", { exact: true })).toBeVisible();
    const subscription = await (await page.request.get("/api/subscription")).json();
    expect(subscription.status).toBe("active");
    expect(subscription.billingCycle).toBe(cycle);
    await page.goto("/profile");
    await expect(page.getByText("Upgrade to Premium", { exact: true })).toHaveCount(0);
  });
}

test("profile video-upgrade CTA uses Stripe checkout and grants video access", async ({ page }) => {
  await registerAccount(page);

  const premiumCheckout = await page.request.post("/api/stripe/checkout", {
    data: { product: "premium_monthly" },
  });
  expect(premiumCheckout.status()).toBe(200);
  const { sessionId: premiumSessionId } = await premiumCheckout.json();
  await page.request.patch(`/__checkout/${premiumSessionId}`, { data: { payment_status: "paid" } });
  expect((await page.request.get(`/api/stripe/checkout-session/${premiumSessionId}`)).status()).toBe(200);

  await page.goto("/profile");
  await expect(page.getByText("Upgrade to Video Access", { exact: true })).toBeVisible();
  const created = page.waitForResponse(r => r.url().endsWith("/api/stripe/checkout"));
  await page.getByTestId("button-stripe-checkout").click();
  const response = await created;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().product).toBe("video_upgrade");
  await expect(page.getByRole("heading", { name: "Synthetic Stripe checkout" })).toBeVisible();
  const verified = page.waitForResponse(r => r.url().includes("/api/stripe/checkout-session/"));
  await page.getByRole("button", { name: "Complete test payment" }).click();
  expect((await verified).status()).toBe(200);
  expect((await (await page.request.get("/api/subscription")).json()).hasVideoAccess).toBe(true);
});

test("cancelled checkout does not grant Premium", async ({ page }) => {
  await registerAccount(page);
  await page.goto("/profile");
  await page.getByTestId("button-stripe-checkout").click();
  await page.getByRole("link", { name: "Cancel payment" }).click();
  await expect(page).toHaveURL(/\/pricing\?stripe=cancelled$/);
  expect((await (await page.request.get("/api/subscription")).json()).status).toBe("free");
});

test("a failed checkout leaves the billing button retryable", async ({ page }) => {
  await registerAccount(page);
  await page.route("**/api/stripe/checkout", route => route.fulfill({
    status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary outage" }),
  }));
  await page.goto("/profile");
  await page.getByTestId("button-stripe-checkout").click();
  await expect(page.getByTestId("button-stripe-checkout")).toBeEnabled();
  await expect(page.getByText("Temporary outage", { exact: true })).toBeVisible();
  expect((await (await page.request.get("/api/subscription")).json()).status).toBe("free");
});

for (const [product, expected] of [
  ["premium_monthly", "monthly"], ["premium_annual", "annual"], ["video_upgrade", "video"],
] as const) {
  test(`verifies paid ${expected} checkout, enforces ownership, and is idempotent`, async ({ page, browser }) => {
    await registerAccount(page);
    const created = await page.request.post("/api/stripe/checkout", { data: { product } });
    expect(created.status()).toBe(200);
    const { sessionId } = await created.json();
    expect(sessionId).toMatch(/^cs_test_/);
    const url = `/api/stripe/checkout-session/${sessionId}`;
    const pending = await page.request.get(url);
    expect(pending.status()).toBe(200);
    expect(await pending.json()).toMatchObject({ paid: false, fulfilled: false });
    const other = await browser.newPage();
    await registerAccount(other);
    expect((await other.request.get(url)).status()).toBe(403);
    await page.request.patch(`/__checkout/${sessionId}`, { data: { payment_status: "paid" } });
    const verified = await page.request.get(url);
    expect(verified.status()).toBe(200);
    expect(await verified.json()).toMatchObject({ paid: true, fulfilled: true });
    const beforeReplay = await (await page.request.get("/api/subscription")).json();
    if (expected === "video") {
      expect(beforeReplay.hasVideoAccess).toBe(true);
      expect((await (await page.request.get("/api/auth/user")).json()).hasVideoAccess).toBe(true);
    } else {
      expect(beforeReplay.status).toBe("active");
      expect(beforeReplay.billingCycle).toBe(expected);
    }
    const replay = await page.request.get(url);
    expect(replay.status()).toBe(200);
    expect(await replay.json()).toMatchObject({ paid: true, fulfilled: false });
    expect((await (await page.request.get("/api/subscription")).json()).currentPeriodEnd)
      .toBe(beforeReplay.currentPeriodEnd);
    expect((await other.request.get(url)).status()).toBe(403);
    expect((await (await other.request.get("/api/subscription")).json()).status).toBe("free");
    await other.close();
  });
}

test("rejects malformed checkout requests, mispriced paid sessions, and wrong currency", async ({ page }) => {
  await registerAccount(page);
  for (const data of [{ product: "unknown" }, { product: "premium_monthly", amount: 1 }]) {
    expect((await page.request.post("/api/stripe/checkout", { data })).status()).toBe(400);
  }
  expect((await page.request.get("/api/stripe/checkout-session/not-a-session")).status()).toBe(400);
  for (const override of [{ amount_total: 1 }, { currency: "eur" }]) {
    const created = await page.request.post("/api/stripe/checkout", { data: { product: "premium_annual" } });
    const { sessionId } = await created.json();
    await page.request.patch(`/__checkout/${sessionId}`, { data: { payment_status: "paid", ...override } });
    expect((await page.request.get(`/api/stripe/checkout-session/${sessionId}`)).status()).toBe(500);
  }
  expect((await (await page.request.get("/api/subscription")).json()).status).toBe("free");
});

for (const months of [1, 6, 12]) {
  for (const webhookFirst of [false, true]) {
    test(`${months}-month gift without recipient email remains visible and redeemable (${webhookFirst ? "webhook" : "browser"} first)`, async ({ page, browser }) => {
      await registerAccount(page);
      await page.goto("/pricing");
      await page.getByTestId("button-toggle-gift").click();
      await page.getByTestId(`button-gift-${months}month`).click();
      await expect(page.getByTestId("input-recipient-email")).toBeEmpty();
      const created = page.waitForResponse(r => r.url().endsWith("/api/stripe/checkout"));
      await page.getByTestId("card-gift-purchase").getByTestId("button-stripe-checkout").click();
      const response = await created;
      expect(response.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Synthetic Stripe checkout" })).toBeVisible();
      // Checkout immediately navigates away; Chromium can discard the old
      // response body. The hosted URL carries the same opaque session ID.
      const sessionId = new URL(page.url()).pathname.split("/").at(-1)!;
      expect(sessionId).toMatch(/^cs_test_/);
      const verifyUrl = `/api/stripe/checkout-session/${sessionId}`;
      if (webhookFirst) {
        await page.request.patch(`/__checkout/${sessionId}`, { data: { payment_status: "paid" } });
        expect((await page.request.post(`/__checkout/${sessionId}/webhook`)).status()).toBe(200);
      }
      const verified = page.waitForResponse(r => r.url().includes(verifyUrl));
      await page.getByRole("button", { name: "Complete test payment" }).click();
      const returned = await verified;
      expect(returned.status()).toBe(200);
      const result = await returned.json();
      expect(result).toMatchObject({ paid: true, fulfilled: !webhookFirst, giftMonths: months });
      expect(result.giftCode).toMatch(/^[A-F0-9]{12}$/);
      await expect(page.getByTestId("text-gift-code")).toHaveText(result.giftCode);
      const replay = await (await page.request.get(verifyUrl)).json();
      expect(replay).toMatchObject({ fulfilled: false, giftCode: result.giftCode });
      // The return page is not the only recovery path: refresh Profile later.
      await page.goto("/profile");
      await page.reload();
      const history = await (await page.request.get("/api/billing/history")).json();
      expect(history.giftsSent).toHaveLength(1);
      const gift = history.giftsSent[0];
      expect(gift.recipientEmail).toBeNull();
      await expect(page.getByTestId(`text-billing-gift-code-${gift.id}`)).toContainText(result.giftCode);
      expect((await page.request.post("/api/gifts/redeem", { data: { code: gift.code } })).status()).toBe(400);
      const recipient = await browser.newPage();
      await registerAccount(recipient);
      expect((await recipient.request.get(verifyUrl)).status()).toBe(403);
      expect((await (await recipient.request.get("/api/billing/history")).json()).giftsSent).toEqual([]);
      await recipient.goto(`/redeem?code=${gift.code}`);
      await recipient.getByTestId("button-redeem-submit").click();
      await expect(recipient.getByTestId("card-redeem-success")).toBeVisible();
      expect((await (await recipient.request.get("/api/subscription")).json()).status).toBe("active");
      expect((await recipient.request.post("/api/gifts/redeem", { data: { code: gift.code } })).status()).toBe(400);
      expect((await (await page.request.get("/api/billing/history")).json()).giftsSent).toHaveLength(1);
      await recipient.close();
    });
  }
}
