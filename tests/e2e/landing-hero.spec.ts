import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

async function readAnimatedHeadline(page: Page) {
  const lines = await page.getByTestId("hero-animated-copy").locator(":scope > span").allInnerTexts();
  return lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
}

async function readAccessibleHeadline(page: Page) {
  return (await page.getByTestId("hero-accessible-heading").textContent() ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

async function serveSignedOut(page: Page) {
  await page.route("**/api/auth/user", (route) => route.fulfill({ status: 401, body: "" }));
}

async function controlCarouselTimer(page: Page) {
  await page.addInitScript(() => {
    const originalSetInterval = window.setInterval.bind(window);
    const testWindow = window as Window & {
      __heroCarouselTick?: () => void;
      __heroCarouselDelay?: number;
    };
    window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (timeout === 5_000 && typeof handler === "function") {
        testWindow.__heroCarouselTick = handler as () => void;
        testWindow.__heroCarouselDelay = timeout;
        return 0;
      }
      return originalSetInterval(handler, timeout, ...args);
    }) as typeof window.setInterval;
  });
}

test("landing headlines type before rotation and restart after dot selection", async ({ page }) => {
  await serveSignedOut(page);
  await controlCarouselTimer(page);
  await page.goto("/");

  await expect(page.getByTestId("hero-accessible-heading")).toBeAttached();
  const firstHeadline = await readAccessibleHeadline(page);
  expect(firstHeadline).not.toBe("");
  await expect.poll(() => readAnimatedHeadline(page)).toBe(firstHeadline);
  expect(await page.evaluate(() => (
    (window as Window & { __heroCarouselDelay?: number }).__heroCarouselDelay
  ))).toBe(5_000);

  await page.getByRole("button", { name: "Show story preview 2" }).click();
  await expect(page.getByRole("button", { name: "Show story preview 2" }))
    .toHaveAttribute("aria-current", "true");
  const secondHeadline = await readAccessibleHeadline(page);
  expect(secondHeadline).not.toBe("");
  const restartedText = await readAnimatedHeadline(page);
  expect(restartedText.length).toBeLessThan(secondHeadline.length);
  expect(secondHeadline.startsWith(restartedText)).toBe(true);
  await expect.poll(() => readAnimatedHeadline(page)).toBe(secondHeadline);

  await page.evaluate(() => (
    (window as Window & { __heroCarouselTick?: () => void }).__heroCarouselTick?.()
  ));
  await expect(page.getByRole("button", { name: "Show story preview 3" }))
    .toHaveAttribute("aria-current", "true");
  const thirdHeadline = await readAccessibleHeadline(page);
  const automaticallyRestartedText = await readAnimatedHeadline(page);
  expect(thirdHeadline).not.toBe(secondHeadline);
  expect(thirdHeadline.startsWith(automaticallyRestartedText)).toBe(true);
});

test("reduced-motion preference displays the complete hero headline immediately", async ({ page }) => {
  await serveSignedOut(page);
  await controlCarouselTimer(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const headline = await readAccessibleHeadline(page);
  expect(headline).not.toBe("");
  expect(await readAnimatedHeadline(page)).toBe(headline);
});
