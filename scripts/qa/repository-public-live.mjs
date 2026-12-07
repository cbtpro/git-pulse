import { toolPath } from "../lib/tool-path.mjs";
import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";

// Opt-in online smoke test: real public GitHub responses, no saved accounts,
// credentials by default, request mocks or mutations. Opt-in authenticated mode
// uses gh's existing session only in this temporary browser context. Never log
// credentials; mask exceptions as Playwright can include filled text in errors.
// Keep outside CI to avoid rate limits.
const origin = process.env.GITPULSE_TEST_URL || "http://localhost:1420";
const token =
  process.env.GITPULSE_LIVE_AUTH === "1"
    ? execFileSync(toolPath("gh"), ["auth", "token"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
    : "";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
const cases = [
  {
    repo: "cbtpro/git-pulse",
    width: 390,
    document: "GitHub Actions 部署说明",
    code: "package.json",
    image: "packages/app/public/icons/icon-512.png",
  },
  {
    repo: "vitejs/vite",
    width: 1280,
    document: "Contributing Guide",
    code: "packages/vite/src/node/index.ts",
    image: "docs/public/logo.svg",
  },
];
try {
  for (const item of cases) {
    const context = await browser.newContext({
      viewport: { width: item.width, height: 844 },
    });
    context.setDefaultTimeout(30000);
    context.setDefaultNavigationTimeout(60000);
    const errors = [];
    const failedApi = [];
    let apiRequests = 0;
    await context.route("https://api.github.com/**", (route) => {
      const request = route.request();
      expect(request.method()).toBe("GET");
      expect(Boolean(request.headers().authorization)).toBe(Boolean(token));
      apiRequests++;
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (
        response.url().startsWith("https://api.github.com/") &&
        response.status() >= 400 &&
        !(
          response.status() === 404 &&
          new URL(response.url()).pathname.startsWith("/user/starred/")
        )
      )
        failedApi.push({ url: response.url(), status: response.status() });
    });
    if (token) {
      await page.goto(`${origin}/#/profile/settings`);
      await page
        .locator(".gp-topbar")
        .getByRole("button", { name: "登录", exact: true })
        .click();
      if (await page.getByRole("radio", { name: "Token 登录" }).count())
        await page.getByText("Token 登录", { exact: true }).click();
      await page.getByLabel("Personal Access Token").fill(token);
      await page
        .getByRole("button", { name: "使用 Token 登录", exact: true })
        .click();
      await expect(
        page
          .locator(".gp-topbar")
          .getByRole("button", { name: "登录", exact: true }),
      ).toHaveCount(0, { timeout: 30000 });
    }
    const viewer = page.locator("[data-route-active=true] .gp-file-viewer");
    const open = async (path) => {
      await page.goto(
        `${origin}/#/repo/${item.repo}?${new URLSearchParams({ ref: "main", path })}`,
      );
      await expect(viewer).toHaveAttribute(
        "aria-label",
        path.split("/").at(-1),
        { timeout: 30000 },
      );
    };
    await open("README.md");
    if (!token)
      await expect(
        page.getByRole("button", { name: "登录", exact: true }),
      ).toBeVisible();
    await expect(page.getByText("公开仓库", { exact: true })).toBeVisible();
    await expect(viewer.locator(".gp-repository-markdown")).toBeVisible();
    if (item.repo === "vitejs/vite") {
      await viewer.locator(".gp-repository-markdown").scrollIntoViewIfNeeded();
      const logo = viewer.getByRole("img", { name: "vite logo", exact: true });
      await expect(logo).toBeVisible();
      await expect
        .poll(() => logo.evaluate((image) => image.naturalWidth), {
          timeout: 20000,
        })
        .toBeGreaterThan(0);
    }
    await viewer.getByRole("button", { name: "源码", exact: true }).click();
    await expect(viewer.locator("pre code")).toContainText(
      item.repo === "vitejs/vite" ? "# Vite" : "# GitPulse",
    );
    await viewer.getByRole("button", { name: "预览", exact: true }).click();
    await viewer
      .getByRole("link", { name: item.document, exact: true })
      .click();
    await expect(viewer).not.toHaveAttribute("aria-label", "README.md", {
      timeout: 30000,
    });
    await expect(viewer.locator(".gp-repository-markdown")).toBeVisible({
      timeout: 30000,
    });
    expect(page.url()).toContain("ref=main");
    await page.goBack();
    await expect(viewer).toHaveAttribute("aria-label", "README.md");
    await open(item.code);
    await expect(
      viewer
        .locator(item.code.endsWith(".json") ? ".gp-json-preview" : ".token")
        .first(),
    ).toBeVisible({ timeout: 30000 });
    await viewer.getByRole("button", { name: "源码", exact: true }).click();
    expect(
      (await viewer.locator("pre code").textContent()).length,
    ).toBeGreaterThan(50);
    await open(item.image);
    const image = viewer.getByRole("img", {
      name: item.image.split("/").at(-1),
      exact: true,
    });
    await expect(image).toBeVisible({ timeout: 30000 });
    await expect
      .poll(() => image.evaluate((element) => element.naturalWidth))
      .toBeGreaterThan(0);
    await viewer.getByRole("button", { name: "200%", exact: true }).click();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(item.width);
    await mkdir("review-artifacts", { recursive: true });
    await page.screenshot({
      path: `review-artifacts/public-live-${item.repo.replace("/", "-")}.png`,
      animations: "disabled",
    });
    await viewer.getByRole("button", { name: "源码", exact: true }).click();
    if (item.image.endsWith(".svg"))
      await expect(viewer.locator("pre code")).toContainText("<svg");
    else
      await expect(
        viewer.getByText("二进制文件没有可显示的文本源码。"),
      ).toBeVisible();
    await page.goto(
      `${origin}/#/repo/${item.repo}?${new URLSearchParams({ tab: "commits", ref: "main" })}`,
    );
    const active = page.locator("[data-route-active=true]");
    const commitList = active.getByRole("region", {
      name: "提交记录",
      exact: true,
    });
    const firstCommit = commitList.locator(".gp-commit-title").first();
    await expect(firstCommit).toBeVisible({ timeout: 30000 });
    const firstTitle = await firstCommit.textContent();
    const commitHref = await firstCommit.getAttribute("href");
    const expectedSha = new URLSearchParams(commitHref.split("?")[1]).get(
      "commit",
    );
    expect(expectedSha).toMatch(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i);
    await firstCommit.click();
    const commitDetail = active.getByRole("region", {
      name: "提交详情",
      exact: true,
    });
    await expect(commitDetail.locator(".gp-commit-full-sha")).toHaveText(
      expectedSha,
      { timeout: 30000 },
    );
    await expect(commitDetail.getByRole("heading", { level: 2 })).toHaveText(
      firstTitle,
    );
    const changedFiles = commitDetail.locator(".gp-commit-file");
    const fileCount = await changedFiles.count();
    expect(fileCount).toBeLessThanOrEqual(100);
    if (fileCount) {
      const firstFile = changedFiles.first();
      await firstFile.locator("summary").click();
      await expect(firstFile.locator(".gp-commit-file-body")).toBeVisible();
      await expect(firstFile.getByRole("link")).toHaveAttribute(
        "href",
        /ref=[a-f0-9]{40,64}/,
      );
      if (await firstFile.locator("pre code").count())
        expect(
          (await firstFile.locator("pre code").textContent()).length,
        ).toBeGreaterThan(0);
      else await expect(firstFile).toContainText("此文件没有可显示的差异");
    } else {
      await expect(commitDetail).toContainText("此提交没有可展示的文件改动。");
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(item.width);
    await page.screenshot({
      path: `review-artifacts/public-live-commits-${item.repo.replace("/", "-")}.png`,
      animations: "disabled",
    });
    await commitDetail
      .getByRole("link", { name: "返回提交记录", exact: true })
      .click();
    await expect(commitList.locator(".gp-commit-title").first()).toHaveText(
      firstTitle,
    );
    expect(new URLSearchParams(page.url().split("?")[1]).get("tab")).toBe(
      "commits",
    );
    expect(new URLSearchParams(page.url().split("?")[1]).has("commit")).toBe(
      false,
    );
    expect(failedApi).toEqual([]);
    expect(errors).toEqual([]);
    console.log(
      `${item.repo} ${item.width}px: LIVE ${token ? "signed-in" : "anonymous"} README, relative link/back, source code, image/zoom/source, commit list/detail/SHA/files/back passed (${apiRequests} read-only API requests)`,
    );
    await context.close();
  }
} catch (error) {
  console.error(
    token ? String(error).replaceAll(token, "[redacted]") : String(error),
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
