import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const output = "review-artifacts/billing-browser";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
const origin = process.env.GITPULSE_TEST_URL || "http://127.0.0.1:1420";
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 932 },
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15",
      isMobile: width < 600,
      hasTouch: true,
    });
    await context.addInitScript(() => {
      window.isTauri = true;
      const state = () => ({
        supported: true,
        entitled: localStorage.getItem("qa-purchased") === "yes",
        available: true,
        displayPrice: "¥12.00",
        productID: "com.chenbitao.gitpulse.pro.lifetime",
        outcome: "none",
      });
      window.__TAURI_INTERNALS__ = {
        invoke: async (command, args = {}) => {
          switch (command) {
            case "lifetime_purchase":
              if (args.action === "purchase")
                localStorage.setItem("qa-purchased", "yes");
              return {
                ...state(),
                outcome:
                  args.action === "purchase"
                    ? "purchased"
                    : args.action === "restore"
                      ? state().entitled
                        ? "restored"
                        : "notPurchased"
                      : "none",
              };
            case "read_auth_vault":
              return localStorage.getItem("qa-vault");
            case "write_auth_vault":
              localStorage.setItem("qa-vault", args.value);
              return;
            case "clear_auth_vault":
              localStorage.removeItem("qa-vault");
              return;
            case "compare_auth_vault":
              if (localStorage.getItem("qa-vault") !== args.expected)
                return false;
              if (args.value === null) localStorage.removeItem("qa-vault");
              else localStorage.setItem("qa-vault", args.value);
              return true;
            case "contribution_widget_status":
              return { supported: true, available: true, canPin: false };
            case "sync_contribution_widget":
              if (args.snapshot.status !== "signedOut" && !state().entitled)
                throw new Error("Purchase required");
              return;
            case "configure_safe_area":
              return { top: 0, right: 0, bottom: 0, left: 0 };
            case "set_navigation_gestures":
              return;
            default:
              throw new Error(`Unexpected native command ${command}`);
          }
        },
      };
    });
    await context.route("https://api.github.com/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/user") {
        const second = route
          .request()
          .headers()
          .authorization?.includes("second");
        return route.fulfill({
          json: {
            id: second ? 2 : 1,
            login: second ? "second" : "first",
            name: second ? "Second" : "First",
            avatar_url: "",
            public_repos: 0,
            followers: 0,
            following: 0,
          },
        });
      }
      if (url.pathname === "/graphql")
        return route.fulfill({
          json: {
            data: {
              user: {
                contributionsCollection: {
                  contributionCalendar: {
                    totalContributions: 1,
                    weeks: [
                      {
                        contributionDays: [
                          {
                            date: "2026-12-05",
                            weekday: 6,
                            contributionCount: 1,
                            contributionLevel: "FIRST_QUARTILE",
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        });
      return route.fulfill({
        json: url.pathname.startsWith("/search")
          ? { items: [], total_count: 0 }
          : [],
      });
    });
    const errors = [];
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/#/profile/settings`);
    const card = page.locator("#gp-lifetime-purchase");
    const purchase = card.getByRole("button", { name: "¥12.00 终身解锁" });
    await expect(purchase).toBeEnabled();
    const login = (token) =>
      page.evaluate(async (value) => {
        const { useAuthStore } = await import("/src/stores/authStore.ts");
        return useAuthStore.getState().loginWithToken(value);
      }, token);
    expect(await login("first-fixture")).toBe(true);
    await expect(
      page.getByRole("button", { name: "添加账号", exact: true }),
    ).toBeDisabled();
    expect(await login("second-fixture")).toBe(false);
    await card.screenshot({ path: `${output}/free-${width}.png` });
    await purchase.click();
    await expect(card.getByText("已终身解锁")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "添加账号", exact: true }),
    ).toBeEnabled();
    expect(await login("second-fixture")).toBe(true);
    await expect(page.getByText("@second", { exact: true })).toBeVisible();
    await card.screenshot({ path: `${output}/unlocked-${width}.png` });
    await page.reload();
    await expect(card.getByText("已终身解锁")).toBeVisible();
    await card.getByRole("button", { name: "恢复购买" }).click();
    await page.evaluate(async () => {
      localStorage.removeItem("qa-purchased");
      const { useBillingStore } =
        await import("/src/services/billing/LifetimePurchase.ts");
      await useBillingStore.getState().refresh();
    });
    await expect(purchase).toBeVisible();
    await expect(
      page.getByRole("button", { name: "添加账号", exact: true }),
    ).toBeDisabled();
    await page.goto(`${origin}/#/profile/offline`);
    await expect(
      page.getByText("离线工作区属于终身版增值功能。"),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "搜索离线副本" }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
    console.log(
      `${width}px mocked iOS: free/pro, price, purchase, restore, restart, revocation and offline gate passed`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
