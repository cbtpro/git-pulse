import { chromium, webkit, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const origin = process.env.GITPULSE_TEST_URL || "http://localhost:1420";
const browser =
  process.env.GITPULSE_TEST_BROWSER === "webkit"
    ? await webkit.launch()
    : await chromium.launch({
        executablePath:
          process.env.CHROME_PATH ||
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
      });
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const source =
  'export const message: string = "你好 GitPulse";\n// ' +
  "long line ".repeat(60) +
  "\n";
const content = (path, text) => ({
  type: "file",
  name: path.split("/").at(-1),
  path,
  sha: path,
  size: Buffer.byteLength(text),
  content: Buffer.from(text).toString("base64"),
  encoding: "base64",
  html_url: `https://github.com/octo/project/blob/main/${path}`,
  download_url: null,
});
const markdown =
  "# Preview guide\n\n[Next file](../src/main.ts) · [Jump](#details)\n\n![Repository image](../assets/logo.png)\n\n| Feature | Status |\n| --- | --- |\n| Markdown | Ready |\n\n<script>window.attacked = true</script>\n\n## Details\n\nReadable **documentation** with `inline code`.\n";
const files = {
  "docs/guide.md": content("docs/guide.md", markdown),
  "src/main.ts": content("src/main.ts", source),
  "assets/logo.png": {
    ...content("assets/logo.png", ""),
    content: png,
    size: 68,
  },
  "assets/large.png": {
    ...content("assets/large.png", ""),
    encoding: "none",
    size: 1_200_000,
  },
  "assets/icon.svg": content(
    "assets/icon.svg",
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#33aaff"/><script>window.attacked=true</script></svg>',
  ),
  "empty.txt": content("empty.txt", ""),
  "data.bin": content("data.bin", "\0binary"),
};
try {
  for (const scenario of [
    "private-signed-in",
    "public-signed-in",
    "public-guest",
  ]) {
    const signedIn = scenario !== "public-guest";
    for (const width of [390, 1280]) {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
      });
      const errors = [];
      let rawRequests = 0;
      await context.route("https://api.github.com/**", (route) => {
        const url = new URL(route.request().url());
        expect(route.request().method()).toBe("GET");
        if (url.pathname.startsWith("/repos/")) {
          expect(route.request().headers().authorization).toBe(
            signedIn ? "Bearer file-preview-token" : undefined,
          );
        }
        if (url.pathname === "/user")
          return route.fulfill({
            json: { id: 99123, login: "file-reader", avatar_url: "" },
          });
        if (url.pathname.includes("/contents/")) {
          expect(["feature/docs", "release/docs"]).toContain(
            url.searchParams.get("ref"),
          );
          expect(route.request().headers().authorization).toBe(
            signedIn ? "Bearer file-preview-token" : undefined,
          );
          const path = decodeURIComponent(url.pathname.split("/contents/")[1]);
          if (
            route.request().headers().accept ===
            "application/vnd.github.raw+json"
          ) {
            rawRequests++;
            return route.fulfill({
              contentType: "application/octet-stream",
              body: Buffer.from(png, "base64"),
            });
          }
          return route.fulfill({ json: files[path] || [] });
        }
        if (url.pathname === "/repos/octo/project")
          return route.fulfill({
            json: {
              id: 1,
              name: "project",
              full_name: "octo/project",
              description: "File preview fixture",
              html_url: "https://github.com/octo/project",
              default_branch: "feature/docs",
              private: scenario === "private-signed-in",
              stargazers_count: 0,
            },
          });
        if (url.pathname.includes("/git/trees/"))
          return route.fulfill({
            json: {
              sha: "a".repeat(40),
              truncated: false,
              tree: Object.keys(files).map((path) => ({
                path,
                type: "blob",
                sha: "a".repeat(40),
              })),
            },
          });
        if (url.pathname.endsWith("/branches"))
          return route.fulfill({
            json: [{ name: "feature/docs" }, { name: "release/docs" }],
          });
        if (url.pathname.endsWith("/readme"))
          return route.fulfill({
            json: {
              ...files["docs/guide.md"],
              name: "README.md",
              path: "docs/README.md",
            },
          });
        if (url.pathname.startsWith("/user/starred/"))
          return route.fulfill({ status: 404, json: {} });
        return route.fulfill({
          json: url.pathname.startsWith("/search/")
            ? { items: [], total_count: 0 }
            : [],
        });
      });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin);
      if (signedIn) {
        await page.getByRole("button", { name: "登录", exact: true }).click();
        const tokenTab = page.getByRole("radio", { name: "Token 登录" });
        if (await tokenTab.count())
          await page.getByText("Token 登录", { exact: true }).click();
        await page
          .getByLabel("Personal Access Token")
          .fill("file-preview-token");
        await page
          .getByRole("button", { name: "使用 Token 登录", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "登录", exact: true }),
        ).toHaveCount(0);
      }
      const open = async (path) => {
        await page.goto(
          `${origin}/#/repo/octo/project?${new URLSearchParams({ ref: "feature/docs", path })}`,
        );
        await expect(viewer).toHaveAttribute(
          "aria-label",
          path.split("/").at(-1),
        );
        await expect(viewer).toBeVisible();
      };
      const viewer = page.locator("[data-route-active=true] .gp-file-viewer");
      const mode = (name) =>
        viewer.getByRole("button", { name, exact: true }).click();
      const fits = async () =>
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
      await open("docs/guide.md");
      await expect(
        viewer.getByRole("heading", { name: "Preview guide" }),
      ).toBeVisible();
      await viewer
        .locator(".gp-markdown-image")
        .first()
        .scrollIntoViewIfNeeded();
      await expect(
        viewer.getByRole("img", { name: "Repository image" }),
      ).toBeVisible();
      expect(
        await viewer
          .getByRole("img", { name: "Repository image" })
          .evaluate((image) => image.naturalWidth),
      ).toBe(1);
      expect(await page.evaluate(() => window.attacked)).toBeUndefined();
      await viewer.getByRole("link", { name: "Jump", exact: true }).click();
      expect(page.url()).toContain("path=docs%2Fguide.md");
      await fits();
      await mode("源码");
      expect(await viewer.locator("pre code").textContent()).toBe(markdown);
      await mode("预览");
      await viewer.getByRole("link", { name: "Next file" }).click();
      await expect(page).toHaveURL(/path=src%2Fmain.ts/);
      await expect(viewer.locator(".token.keyword").first()).toBeVisible();
      await fits();
      await mkdir("review-artifacts", { recursive: true });
      await page.screenshot({
        path: `review-artifacts/repository-${scenario}-code-${width}.png`,
        animations: "disabled",
      });
      await mode("源码");
      expect(await viewer.locator("pre code").textContent()).toBe(source);
      await viewer.getByRole("button", { name: "自动换行" }).click();
      await expect(viewer.locator("pre")).toHaveClass(/is-wrapped/);
      await page.goBack();
      await expect(
        viewer.getByRole("heading", { name: "Preview guide" }),
      ).toBeVisible();
      await open("assets/large.png");
      const image = viewer.getByRole("img", { name: "large.png" });
      await expect(image).toBeVisible();
      await viewer.getByRole("button", { name: "200%", exact: true }).click();
      await fits();
      expect(rawRequests).toBe(1);
      await mode("源码");
      await expect(
        viewer.getByText("二进制文件没有可显示的文本源码。"),
      ).toBeVisible();
      await open("assets/icon.svg");
      await expect(viewer.getByRole("img", { name: "icon.svg" })).toBeVisible();
      await page.screenshot({
        path: `review-artifacts/repository-${scenario}-image-${width}.png`,
        animations: "disabled",
      });
      expect(await page.evaluate(() => window.attacked)).toBeUndefined();
      await mode("源码");
      await expect(viewer.locator("pre")).toContainText("<svg xmlns=");
      await open("empty.txt");
      await expect(viewer.getByText("此文件为空。")).toBeVisible();
      await open("data.bin");
      await mode("源码");
      await expect(
        viewer.getByText("二进制文件没有可显示的文本源码。"),
      ).toBeVisible();
      await open("docs/guide.md");
      await expect(
        viewer.getByRole("heading", { name: "Preview guide" }),
      ).toBeVisible();
      await mkdir("review-artifacts", { recursive: true });
      await page.screenshot({
        path: `review-artifacts/repository-${scenario}-preview-${width}.png`,
        animations: "disabled",
      });
      await page.getByRole("combobox", { name: "分支", exact: true }).click();
      await page.getByText("release/docs", { exact: true }).click();
      await expect(page).toHaveURL(/ref=release%2Fdocs/);
      await expect(viewer).toHaveAttribute("aria-label", "README.md");
      await viewer.getByRole("link", { name: "Next file" }).click();
      await expect(page).toHaveURL(/ref=release%2Fdocs/);
      await expect(viewer).toHaveAttribute("aria-label", "main.ts");
      await open("docs/guide.md");
      if (width === 1280) {
        await page.evaluate(() =>
          localStorage.setItem(
            "gitpulse-preferences",
            JSON.stringify({
              state: { theme: "dark", language: "en" },
              version: 0,
            }),
          ),
        );
        await page.reload();
        await expect(
          viewer.getByRole("button", { name: "Source", exact: true }),
        ).toBeVisible();
        await viewer
          .getByRole("button", { name: "Source", exact: true })
          .click();
        await expect(
          viewer.getByRole("button", { name: "Source", exact: true }),
        ).toHaveAttribute("aria-pressed", "true");
        expect(await viewer.locator("pre code").textContent()).toBe(markdown);
        await fits();
        await page.screenshot({
          path: `review-artifacts/repository-${scenario}-source-dark.png`,
          animations: "disabled",
        });
      }
      expect(errors).toEqual([]);
      console.log(
        `${scenario} ${width}px: Markdown/source, highlighted code, retained preview, account headers, branch switching, raw images, SVG isolation, empty/binary states and layout passed`,
      );
      await context.close();
    }
  }
} finally {
  await browser.close();
}
