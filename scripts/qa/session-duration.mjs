import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
const origin = process.env.GITPULSE_TEST_URL || "http://127.0.0.1:1420";
const output = "review-artifacts/session-duration";
await mkdir(output, { recursive: true });
try {
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport });
    const errors = [];
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await context.route("https://api.github.com/**", (route) => {
      if (new URL(route.request().url()).pathname === "/user")
        return route.fulfill({
          json: {
            id: 41,
            login: "session-fixture",
            name: "Session Fixture",
            avatar_url: "",
          },
        });
      return route.fulfill({ json: { items: [], total_count: 0 } });
    });
    await page.goto(`${origin}/#/profile/settings`);
    const duration = page.getByRole("combobox", { name: "认证有效期" });
    await expect(duration).toHaveValue("30");
    await page.evaluate(async () => {
      const { useAuthStore } = await import("/src/stores/authStore.ts");
      await useAuthStore.getState().loginWithToken("session-fixture-token");
    });
    await expect(
      page.getByText("@session-fixture", { exact: true }),
    ).toBeVisible();
    await duration.selectOption("7");
    await expect(
      page.getByText("当前有效期：7 天，设置自动保存在当前设备。"),
    ).toBeVisible();
    await duration.selectOption("365");
    await expect(
      page.getByText("当前有效期：365 天，设置自动保存在当前设备。"),
    ).toBeVisible();
    await duration.selectOption("custom");
    const input = page.getByRole("spinbutton", { name: "自定义天数" });
    await input.fill("0");
    await expect(
      page.getByRole("button", { name: "保存", exact: true }),
    ).toBeDisabled();
    await input.fill("123");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(
      page.getByText("当前有效期：123 天，设置自动保存在当前设备。"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "保存", exact: true }),
    ).toBeEnabled();
    await page.screenshot({
      path: `${output}/${viewport.width}.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const before = await page.evaluate(async () => {
      const { TokenManager } =
        await import("/src/services/auth/TokenManager.ts");
      return TokenManager.getActiveAccount().sessionExpiresAt;
    });
    await page.clock.install({ time: new Date() });
    await page.clock.setSystemTime(new Date(Date.now() + 86400000));
    await context.setOffline(true);
    // A foreground return while offline must still extend the cached login.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.clock.runFor(500);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const { TokenManager } =
            await import("/src/services/auth/TokenManager.ts");
          return TokenManager.getActiveAccount().sessionExpiresAt;
        }),
      )
      .toBeGreaterThan(before + 86000000);
    await context.setOffline(false);
    await page.reload();
    await expect(duration).toHaveValue("custom");
    await expect(input).toHaveValue("123");
    await expect(
      page.getByText("@session-fixture", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "移除账号 session-fixture" })
      .click();
    await expect(page.getByText("尚未连接账号")).toBeVisible();
    await page.reload();
    await expect(page.getByText("尚未连接账号")).toBeVisible();
    await expect(input).toHaveValue("123");
    expect(errors).toEqual([]);
    console.log(
      `${viewport.width}px: presets, custom validation, offline next-day renewal, restart, logout and layout passed`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
