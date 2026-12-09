import speakeasy from "speakeasy";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { ADMIN } from "../support/storage";

const legacyHeroSlides = [
  {
    badge: "FREE",
    title: "Completely Free. No Limits. No Catch.",
    titleHighlight: "No Catch",
    description: "Unlimited voice recordings for every free account.",
    features: [{ icon: "Mic", text: "Unlimited voice recordings" }],
  },
  {
    badge: "PREMIUM",
    title: "Premium",
    titleHighlight: "Unlimited",
    description: "Unlimited recordings for Premium.",
    features: [{ icon: "Crown", text: "Unlimited recordings for Premium." }],
  },
];

const legacyFeatures = [
  { title: "Free plan", desc: "Unlimited voice recordings" },
  { title: "Premium", desc: "Unlimited recordings" },
  {
    title: "Free and Premium plans",
    desc: "Free includes unlimited voice recordings; Premium includes unlimited recordings.",
  },
];

function expectCorrectedCopy(content: {
  heroSlides: Array<{ title: string; description: string; features: Array<{ text: string }> }>;
  featuresContent: Array<{ title: string; desc: string }>;
}) {
  expect(content.heroSlides[0]).toMatchObject({
    title: "Start free — 5 recordings a month, no credit card.",
    description: "5 voice recordings per month for every free account.",
    features: [{ text: "5 voice recordings per month" }],
  });
  expect(content.heroSlides[1]).toMatchObject({
    description: "Unlimited recordings for Premium.",
    features: [{ text: "Unlimited recordings for Premium." }],
  });
  expect(content.featuresContent).toEqual([
    { title: "Free plan", desc: "5 voice recordings per month" },
    { title: "Premium", desc: "Unlimited recordings" },
    {
      title: "Free and Premium plans",
      desc: "Free includes 5 voice recordings per month; Premium includes unlimited recordings.",
    },
  ]);
}

async function expectLandingPageCopy(page: Page) {
  await page.goto("/");

  const heroHeading = page.getByTestId("hero-accessible-heading");
  await expect(heroHeading).toContainText("Start free — 5 recordings a month, no credit card.");
  await expect(page.getByTestId("text-tagline"))
    .toContainText("5 voice recordings per month for every free account.");

  const freeFeature = page.getByTestId("card-feature-free-plan");
  const premiumFeature = page.getByTestId("card-feature-premium");
  const mixedPlanFeature = page.getByTestId("card-feature-free-and-premium-plans");
  await expect(freeFeature).toContainText("5 voice recordings per month");
  await expect(freeFeature).not.toContainText("Unlimited");
  await expect(premiumFeature).toContainText("Unlimited recordings");
  await expect(mixedPlanFeature)
    .toContainText("Free includes 5 voice recordings per month; Premium includes unlimited recordings.");

  await page.getByRole("button", { name: "Show story preview 2" }).click();
  await expect(heroHeading).toContainText("Premium Unlimited");
  await expect(page.getByTestId("text-tagline")).toContainText("Unlimited recordings for Premium.");
}

async function readPersistedContent(page: Page) {
  const response = await page.request.get("/__test/branding");
  expect(response.status()).toBe(200);
  const stored = await response.json();
  return {
    heroSlides: JSON.parse(stored.heroSlides),
    featuresContent: JSON.parse(stored.featuresContent),
  };
}

test("branding CMS GET and PUT normalize saved free claims without changing Premium", async ({ page }) => {
  await page.request.delete("/__test/branding");
  try {
    const seedResponse = await page.request.put("/__test/branding", {
      data: {
        heroSlides: JSON.stringify(legacyHeroSlides),
        featuresContent: JSON.stringify(legacyFeatures),
      },
    });
    expect(seedResponse.status(), await seedResponse.text()).toBe(204);

    const publicResponse = await page.request.get("/api/branding");
    expect(publicResponse.status()).toBe(200);
    const publicBranding = await publicResponse.json();
    expectCorrectedCopy(publicBranding);
    expectCorrectedCopy(await readPersistedContent(page));
    await expectLandingPageCopy(page);

    const adminLogin = await page.request.post("/api/auth/login", {
      data: {
        email: ADMIN.email,
        password: ADMIN.password,
        totpToken: speakeasy.totp({ secret: ADMIN.totpSecret, encoding: "base32" }),
      },
    });
    expect(adminLogin.status(), await adminLogin.text()).toBe(200);

    const putResponse = await page.request.put("/api/branding", {
      data: { heroSlides: legacyHeroSlides, featuresContent: legacyFeatures },
    });
    expect(putResponse.status(), await putResponse.text()).toBe(200);
    const putResult = await putResponse.json();
    expectCorrectedCopy({
      heroSlides: JSON.parse(putResult.heroSlides),
      featuresContent: JSON.parse(putResult.featuresContent),
    });
    expectCorrectedCopy(await readPersistedContent(page));

    const finalPublicResponse = await page.request.get("/api/branding");
    expect(finalPublicResponse.status()).toBe(200);
    expectCorrectedCopy(await finalPublicResponse.json());
  } finally {
    await page.request.delete("/__test/branding");
  }
});
