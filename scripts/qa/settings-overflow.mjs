import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const output = "review-artifacts/settings-overflow";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
try {
  for (const language of ["en", "ja"])
    for (const width of [320, 375, 430, 768]) {
      const context = await browser.newContext({
        viewport: { width, height: 932 },
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15",
        isMobile: width < 600,
      });
      await context.addInitScript((language) => {
        localStorage.setItem(
          "gitpulse-preferences",
          JSON.stringify({ state: { language }, version: 0 }),
        );
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          invoke: async (command, args = {}) => {
            switch (command) {
              case "apple_sign_in":
                return {
                  supported: true,
                  profile: {
                    user: "local-fixture",
                    name: "Layout Fixture",
                    email:
                      "long-account-name-for-layout@privaterelay.appleid.com",
                  },
                  outcome: "signedIn",
                };
              case "lifetime_purchase":
                return {
                  supported: true,
                  entitled: false,
                  available: true,
                  displayPrice: "¥12.00",
                  productID: "com.chenbitao.gitpulse.pro.lifetime",
                  outcome: "none",
                };
              case "read_auth_vault":
                return localStorage.getItem("qa-vault");
              case "compare_auth_vault":
                if (localStorage.getItem("qa-vault") !== args.expected)
                  return false;
                localStorage.setItem("qa-vault", args.value);
                return true;
              case "contribution_widget_status":
                return { supported: true, available: true, canPin: false };
              case "sync_contribution_widget":
              case "set_navigation_gestures":
                return;
              case "configure_safe_area":
                return { top: 0, bottom: 0, left: 0, right: 0 };
              default:
                throw new Error(`Unexpected native command ${command}`);
            }
          },
        };
      }, language);
      const page = await context.newPage();
      await page.route("https://api.github.com/**", (route) =>
        route.fulfill({ json: { items: [], total_count: 0 } }),
      );
      await page.goto(
        `${process.env.GITPULSE_TEST_URL || "http://127.0.0.1:1420"}/#/profile/settings`,
      );
      const deletion = page.getByRole("button", {
        name:
          language === "en"
            ? "Delete account on this device"
            : "この端末のアカウントを削除",
        exact: true,
      });
      await expect(deletion).toBeVisible();
      const overflow = () =>
        page.evaluate(() => ({
          viewport: innerWidth,
          page: document.documentElement.scrollWidth,
          offenders: [...document.querySelectorAll("main *, .arco-modal *")]
            .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
            .slice(0, 8)
            .map((e) => `${e.tagName}.${e.className}`),
        }));
      expect(
        (await overflow()).page,
        JSON.stringify(await overflow()),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: `${output}/${language}-${width}.png`,
        fullPage: true,
      });
      await deletion.click();
      await expect(page.locator(".gp-account-delete-modal")).toBeVisible();
      await expect
        .poll(() =>
          page
            .locator(".gp-account-delete-modal")
            .evaluate((e) => getComputedStyle(e).opacity),
        )
        .toBe("1");
      expect(
        (await overflow()).page,
        JSON.stringify(await overflow()),
      ).toBeLessThanOrEqual(width);
      const modalBounds = await page
        .locator(".gp-account-delete-modal")
        .boundingBox();
      expect(modalBounds.x).toBeGreaterThanOrEqual(0);
      expect(modalBounds.x + modalBounds.width).toBeLessThanOrEqual(width);
      const buttonsFit = await page
        .locator(".gp-account-delete-modal .arco-modal-footer")
        .evaluate((e) =>
          [...e.querySelectorAll("button")].every(
            (b) =>
              b.getBoundingClientRect().right <=
              e.getBoundingClientRect().right + 1,
          ),
        );
      expect(buttonsFit).toBe(true);
      await page.screenshot({
        path: `${output}/${language}-${width}-confirm.png`,
      });
      console.log(
        `${language} ${width}px: settings and deletion dialog fit without horizontal overflow`,
      );
      await context.close();
    }
} finally {
  await browser.close();
}
