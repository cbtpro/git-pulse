import { chromium, webkit, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const origin = (
  process.env.GITPULSE_TEST_URL || "http://localhost:1420"
).replace(/\/$/, "");
const engine = process.env.GITPULSE_TEST_BROWSER || "chromium";
const browser =
  engine === "webkit"
    ? await webkit.launch()
    : await chromium.launch({
        executablePath:
          process.env.CHROME_PATH ||
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        headless: true,
      });
const sha = "a".repeat(40),
  oldSha = "b".repeat(40),
  folderSha = "c".repeat(40);
function pdfFixture() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const text of ["Reader page one", "Reader page two"]) {
    const body = `BT /F1 20 Tf 30 440 Td (${text}) Tj ET`;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let result = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(result));
    result += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = Buffer.byteLength(result);
  result += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    result += `${String(offset).padStart(10, "0")} 00000 n \n`;
  result += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return result;
}
const source = Array.from(
  { length: 2400 },
  (_, i) =>
    `const line${i + 1} = ${i === 1200 || i === 2200 ? '"needle"' : i + 1};`,
).join("\n");
const markdown =
  '# Reader guide\n\n[Code](../src/main.ts)\n\n## Examples\n\n```typescript\nconst greeting: string = "hello";\n```\n\n| Name | Value |\n| --- | --- |\n| safe | <script>window.readerAttack=true</script> |\n\n![Unavailable](https://fixture.invalid/missing.png)\n';
const file = (path, text) => ({
  type: "file",
  name: path.split("/").at(-1),
  path,
  sha,
  size: Buffer.byteLength(text),
  content: Buffer.from(text).toString("base64"),
  encoding: "base64",
  html_url: `https://github.com/octo/project/blob/main/${path}`,
  download_url: null,
});
const files = {
  "docs/guide.md": file("docs/guide.md", markdown),
  "src/main.ts": file("src/main.ts", source),
  "data.csv": file(
    "data.csv",
    "Name,Value\n" +
      Array.from({ length: 120 }, (_, i) => `person-${i},${i}`).join("\n"),
  ),
  "config.json": file(
    "config.json",
    JSON.stringify({
      nested: { message: "<script>attack</script>", list: [1, 2] },
    }),
  ),
  "manual.pdf": file("manual.pdf", pdfFixture()),
};
const roots = [
  { path: "docs", type: "tree", sha: folderSha },
  { path: "src", type: "tree", sha: oldSha },
  ...Object.keys(files)
    .filter((path) => !path.includes("/"))
    .map((path) => ({ path, type: "blob", sha })),
];
await mkdir("review-artifacts", { recursive: true });
let currentPage;
try {
  for (const scenario of [
    "private-signed-in",
    "public-signed-in",
    "public-guest",
  ]) {
    for (const width of [390, 1280]) {
      const signedIn = scenario !== "public-guest";
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        acceptDownloads: true,
      });
      await context.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text) => {
              window.readerClipboard = text;
            },
          },
        });
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: undefined,
        });
      });
      await context.route("https://fixture.invalid/**", (route) =>
        route.fulfill({ status: 404, body: "" }),
      );
      let rateLimited = false;
      const requests = [],
        errors = [];
      await context.route("https://api.github.com/**", (route) => {
        const request = route.request(),
          url = new URL(request.url());
        requests.push(url.pathname);
        expect(request.method()).toBe("GET");
        if (url.pathname.startsWith("/repos/"))
          expect(request.headers().authorization).toBe(
            signedIn ? "Bearer reader-test-token" : undefined,
          );
        if (url.pathname === "/user")
          return route.fulfill({
            json: { id: 99123, login: "reader-fixture", avatar_url: "" },
          });
        if (url.pathname === "/repos/octo/project")
          return route.fulfill({
            json: {
              id: 1,
              name: "project",
              full_name: "octo/project",
              description: "Repository reader acceptance fixture",
              default_branch: "feature/docs",
              private: scenario === "private-signed-in",
              stargazers_count: 0,
              html_url: "https://github.com/octo/project",
            },
          });
        if (url.pathname.includes("/git/trees/")) {
          const ref = decodeURIComponent(url.pathname.split("/git/trees/")[1]);
          const truncated = scenario === "public-guest";
          const children =
            ref === folderSha
              ? [{ path: "guide.md", type: "blob", sha }]
              : ref === oldSha
                ? [{ path: "main.ts", type: "blob", sha }]
                : roots;
          return route.fulfill({
            json: {
              sha,
              truncated: truncated && url.searchParams.has("recursive"),
              tree: truncated
                ? children
                : [
                    ...roots,
                    ...["docs/guide.md", "src/main.ts"].map((path) => ({
                      path,
                      type: "blob",
                      sha,
                    })),
                  ],
            },
          });
        }
        if (rateLimited && url.pathname.includes("/contents"))
          return route.fulfill({
            status: 429,
            headers: { "retry-after": "30" },
            json: { message: "API rate limit exceeded" },
          });
        if (url.pathname.includes("/contents/")) {
          const path = decodeURIComponent(url.pathname.split("/contents/")[1]);
          if (url.searchParams.get("ref") === oldSha)
            return route.fulfill({
              json: file(
                path,
                "const before = true;\n" +
                  source.split("\n").slice(1).join("\n"),
              ),
            });
          return route.fulfill({ json: files[path] || [] });
        }
        if (url.pathname.endsWith("/contents"))
          return route.fulfill({ json: Object.values(files) });
        if (url.pathname.endsWith("/branches"))
          return route.fulfill({ json: [{ name: "feature/docs" }] });
        if (url.pathname.endsWith("/readme"))
          return route.fulfill({ json: files["docs/guide.md"] });
        if (url.pathname.endsWith("/commits"))
          return route.fulfill({
            json: [
              {
                sha: oldSha,
                html_url: `https://github.com/octo/project/commit/${oldSha}`,
                commit: {
                  message: "Initial reader file",
                  author: { name: "Octo", date: "2026-01-01T00:00:00Z" },
                },
              },
            ],
          });
        if (url.pathname.startsWith("/user/starred/"))
          return route.fulfill({ status: 404, json: {} });
        return route.fulfill({
          json: url.pathname.startsWith("/search/")
            ? { items: [], total_count: 0 }
            : [],
        });
      });
      context.setDefaultTimeout(15000);
      context.setDefaultNavigationTimeout(30000);
      const page = await context.newPage();
      currentPage = page;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/`);
      if (signedIn) {
        await page.getByRole("button", { name: "登录", exact: true }).click();
        if (await page.getByRole("radio", { name: "Token 登录" }).count())
          await page.getByText("Token 登录", { exact: true }).click();
        await page
          .getByLabel("Personal Access Token")
          .fill("reader-test-token");
        await page
          .getByRole("button", { name: "使用 Token 登录", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "登录", exact: true }),
        ).toHaveCount(0);
      }
      const active = page.locator("[data-route-active=true]");
      const viewer = active.locator(".gp-file-viewer");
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
      const fits = async () =>
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
      console.log(`${engine} ${scenario} ${width}: starting`);
      await open("docs/guide.md");
      await expect(
        viewer.getByRole("heading", { name: "Reader guide" }),
      ).toBeVisible();
      await viewer.getByText("文档目录", { exact: true }).click();
      await viewer
        .getByRole("button", { name: "Examples", exact: true })
        .click();
      expect(page.url()).toContain("path=docs%2Fguide.md");
      await viewer.getByRole("button", { name: "复制代码块" }).click();
      expect(await page.evaluate(() => window.readerClipboard)).toContain(
        "const greeting",
      );
      await expect(viewer.getByText(/图片暂时无法加载/)).toBeVisible();
      expect(await page.evaluate(() => window.readerAttack)).toBeUndefined();
      await fits();
      if (width === 390)
        await active.getByRole("button", { name: "目录与找文件" }).click();
      const tree =
        width === 390
          ? page.locator(".arco-drawer")
          : active.locator(".gp-tree-desktop");
      if (scenario === "public-guest") {
        await expect(
          tree.getByText("大型仓库按目录加载，搜索仅覆盖已加载文件。"),
        ).toBeVisible();
        await expect(tree.locator("[aria-current=page]")).toContainText(
          "guide.md",
        );
        await tree.getByRole("button", { name: "src", exact: true }).click();
      }
      await tree.getByRole("textbox", { name: "搜索文件" }).fill("src/main");
      await page.screenshot({ path: "review-artifacts/reader-tree-debug.png" });
      await tree
        .getByRole("button", { name: "src/main.ts", exact: true })
        .click();
      await expect(viewer).toHaveAttribute("aria-label", "main.ts");
      await viewer.getByRole("textbox", { name: "文件内搜索" }).fill("needle");
      await expect(viewer.locator('[data-code-line="1201"] mark')).toHaveText(
        "needle",
      );
      await viewer.getByRole("button", { name: "下一个匹配" }).click();
      await expect(
        viewer.locator('[data-code-line="2201"].is-selected'),
      ).toBeVisible();
      await viewer.getByRole("button", { name: "复制行链接" }).click();
      expect(await page.evaluate(() => window.readerClipboard)).toMatch(
        /#L2201$/,
      );
      expect(
        await viewer.locator("[data-code-line]").count(),
      ).toBeLessThanOrEqual(1000);
      await viewer.getByRole("button", { name: "自动换行" }).click();
      await viewer.getByRole("button", { name: "增大字号" }).click();
      await viewer
        .getByRole("button", { name: "专注阅读", exact: true })
        .click();
      await expect(active.locator(".gp-repository")).toHaveClass(/is-reading/);
      await fits();
      await page.screenshot({
        path: `review-artifacts/reader-${engine}-${scenario}-${width}.png`,
        animations: "disabled",
      });
      await viewer.getByRole("button", { name: "退出专注阅读" }).click();
      await viewer
        .getByRole("button", { name: "收藏文件", exact: true })
        .click();
      await expect(
        viewer.getByRole("button", { name: "取消文件收藏", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await viewer.getByRole("button", { name: "分享文件" }).click();
      expect(await page.evaluate(() => window.readerClipboard)).toContain(
        "https://github.com/octo/project/blob/feature%2Fdocs/src/main.ts",
      );
      const downloadEvent = page.waitForEvent("download");
      await viewer.getByRole("button", { name: "下载文件" }).click();
      const download = await downloadEvent;
      expect(download.suggestedFilename()).toBe("main.ts");
      expect(await download.failure()).toBeNull();
      await viewer
        .getByRole("button", { name: "文件历史", exact: true })
        .click();
      const modal = page
        .locator(".arco-modal")
        .filter({ hasText: "文件历史与对比" });
      await modal.getByRole("button", { name: "设为旧版本" }).click();
      await modal.getByRole("button", { name: "比较版本" }).click();
      await expect(modal.locator(".gp-file-diff")).toContainText(
        "const before = true;",
      );
      await expect(modal.locator(".gp-diff-add")).toContainText("line1");
      await modal.locator(".arco-modal-close-icon").click();
      await active.getByRole("button", { name: "最近阅读与收藏" }).click();
      const library = page
        .locator(".arco-modal")
        .filter({ hasText: "最近阅读与收藏" });
      await library.getByRole("button", { name: "只看收藏" }).click();
      await expect(
        library.getByRole("link").filter({ hasText: "src/main.ts" }),
      ).toBeVisible();
      await library.locator(".arco-modal-close-icon").click();
      await page.reload();
      await expect(
        viewer.getByRole("button", { name: "自动换行" }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(viewer).toHaveAttribute("style", /14px/);
      if (signedIn)
        await expect(
          viewer.getByRole("button", { name: "取消文件收藏", exact: true }),
        ).toBeVisible();
      await open("data.csv");
      await expect(viewer.locator("tbody tr")).toHaveCount(50);
      await viewer
        .getByRole("textbox", { name: "筛选表格" })
        .fill("person-119");
      await expect(viewer.locator("tbody tr")).toHaveCount(1);
      await fits();
      await open("config.json");
      await expect(viewer.locator(".gp-json-preview")).toBeVisible();
      await viewer
        .locator(".gp-json-node summary")
        .filter({ hasText: "nested" })
        .click();
      await expect(
        viewer.getByText('"<script>attack</script>"', { exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => window.readerAttack)).toBeUndefined();
      console.log(`${engine} ${scenario} ${width}: opening PDF`);
      await open("manual.pdf");
      await expect(viewer.locator(".gp-pdf-text")).toHaveText(
        "Reader page one",
        { timeout: 20000 },
      );
      await viewer.getByText("页面文本", { exact: true }).click();
      await expect(
        viewer.getByRole("img", { name: "PDF 第 1 页" }),
      ).toBeVisible();
      await viewer.getByRole("button", { name: "下一页", exact: true }).click();
      await expect(viewer.locator(".gp-pdf-text")).toHaveText(
        "Reader page two",
      );
      await fits();
      await page.screenshot({
        path: `review-artifacts/reader-pdf-${engine}-${scenario}-${width}.png`,
        animations: "disabled",
      });
      if (scenario === "private-signed-in" && width === 1280) {
        for (const [language, label] of [
          ["zh-TW", "放大字級"],
          ["en", "Increase font size"],
          ["ja", "文字を大きく"],
          ["zh-CN", "增大字号"],
        ]) {
          await page.evaluate(
            ({ language }) => {
              const saved = JSON.parse(
                localStorage.getItem("gitpulse-preferences") ||
                  '{"state":{},"version":0}',
              );
              saved.state.language = language;
              saved.state.theme = language === "en" ? "dark" : "light";
              localStorage.setItem(
                "gitpulse-preferences",
                JSON.stringify(saved),
              );
            },
            { language },
          );
          await page.reload();
          await expect(
            viewer.getByRole("button", { name: label, exact: true }),
          ).toBeVisible();
          await expect(viewer.locator(".gp-pdf-text")).toHaveText(
            "Reader page one",
            { timeout: 20000 },
          );
          if (language === "en")
            await page.screenshot({
              path: `review-artifacts/reader-dark-${engine}.png`,
              animations: "disabled",
            });
        }
      }
      if (signedIn) {
        await page.goto(`${origin}/#/profile/offline`);
        await expect(
          active.getByText("src/main.ts", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          active.getByText("manual.pdf", { exact: true }),
        ).toHaveCount(0);
        await context.setOffline(true);
        await active.getByText("src/main.ts", { exact: true }).first().click();
        await expect(active.locator("pre code")).toContainText(
          "const line2201",
        );
        await context.setOffline(false);
        expect(
          await page.evaluate(() => JSON.stringify(localStorage)),
        ).not.toContain("const line2201");
      }
      if (scenario === "public-guest" && width === 1280) {
        await open("config.json");
        await expect(viewer.locator(".gp-json-preview")).toBeVisible();
        rateLimited = true;
        await active.getByRole("button", { name: "刷新", exact: true }).click();
        await expect(
          active.getByText(/GitHub.*(请求|频繁|上限)/).first(),
        ).toBeVisible();
        await expect(viewer.locator(".gp-json-preview")).toBeVisible();
      }
      expect(errors).toEqual([]);
      console.log(
        `${engine} ${scenario} ${width}: tree, source search, focus, history, library, download, CSV/JSON/PDF passed (${requests.length} read-only requests)`,
      );
      await context.close();
    }
  }
} catch (error) {
  await currentPage
    ?.screenshot({ path: `review-artifacts/reader-failure-${engine}.png` })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
