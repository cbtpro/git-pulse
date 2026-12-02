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
const commitSha = "a".repeat(40),
  parentSha = "b".repeat(40);
const summary = (sha, message, name = "fixture-author") => ({
  sha,
  html_url: `https://github.com/octo/project/commit/${sha}`,
  author: null,
  commit: {
    message,
    author: {
      name,
      email: "fixture@example.invalid",
      date: "2026-12-01T10:00:00Z",
    },
  },
});
const modified = {
  filename: "src/main.ts",
  status: "modified",
  additions: 1,
  deletions: 1,
  changes: 2,
  patch: '@@ -1 +1 @@\n-const value = "before";\n+const value = "after";',
};
const changedFiles = [
  modified,
  {
    filename: "docs/new-name.md",
    previous_filename: "docs/old-name.md",
    status: "renamed",
    additions: 1,
    deletions: 0,
    changes: 1,
    patch: "@@ -0,0 +1 @@\n+# Renamed file",
  },
  {
    filename: "old.txt",
    status: "removed",
    additions: 0,
    deletions: 1,
    changes: 1,
    patch: "@@ -1 +0,0 @@\n-old text",
  },
  {
    filename: "images/logo.png",
    status: "modified",
    additions: 0,
    deletions: 0,
    changes: 0,
  },
];
const document = (path, ref) => {
  const text = ref === parentSha ? "old text\n" : 'const value = "after";\n';
  return {
    type: "file",
    name: path.split("/").at(-1),
    path,
    sha: "c".repeat(40),
    size: text.length,
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
    html_url: `https://github.com/octo/project/blob/${ref}/${path}`,
    download_url: null,
  };
};
await mkdir("review-artifacts", { recursive: true });
let currentPage;
try {
  for (const scenario of ["public-guest", "private-signed-in"]) {
    for (const width of [390, 1280]) {
      const signedIn = scenario === "private-signed-in";
      const context = await browser.newContext({
        viewport: { width, height: 844 },
      });
      context.setDefaultTimeout(15000);
      context.setDefaultNavigationTimeout(30000);
      await context.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text) => {
              window.commitClipboard = text;
            },
          },
        });
      });
      const requests = [],
        errors = [];
      let failRefresh = false;
      await context.route("https://api.github.com/**", (route) => {
        const request = route.request(),
          url = new URL(request.url());
        expect(request.method()).toBe("GET");
        requests.push(url.href);
        if (url.pathname.startsWith("/repos/"))
          expect(request.headers().authorization).toBe(
            signedIn ? "Bearer commit-fixture-token" : undefined,
          );
        if (url.pathname === "/user")
          return route.fulfill({
            json: { id: 99124, login: "commit-reader", avatar_url: "" },
          });
        if (url.pathname === "/repos/octo/project")
          return route.fulfill({
            json: {
              id: 1,
              name: "project",
              full_name: "octo/project",
              description: "Commit history browser fixture",
              default_branch: "feature/docs",
              private: signedIn,
              stargazers_count: 0,
              html_url: "https://github.com/octo/project",
            },
          });
        if (url.pathname.endsWith("/branches"))
          return route.fulfill({
            json: [
              { name: "feature/docs" },
              { name: "release/docs" },
              { name: "empty" },
              { name: "unavailable" },
            ],
          });
        if (url.pathname.endsWith("/commits")) {
          expect(url.searchParams.get("per_page")).toBe("20");
          const ref = url.searchParams.get("sha"),
            page = Number(url.searchParams.get("page"));
          if (ref === "empty")
            return route.fulfill({
              status: 409,
              json: { message: "Git Repository is empty." },
            });
          if (ref === "unavailable" || failRefresh)
            return route.fulfill({
              status: 503,
              json: { message: "Service temporarily unavailable" },
            });
          const entries =
            ref === "release/docs"
              ? [summary("d".repeat(40), "Release branch commit")]
              : Array.from({ length: 20 }, (_, i) =>
                  summary(
                    page === 2 && i === 14
                      ? commitSha
                      : (page * 100 + i).toString(16).padStart(40, "0"),
                    `Feature commit ${(page - 1) * 20 + i + 1}`,
                  ),
                );
          return route.fulfill({
            json: entries,
            headers:
              ref === "feature/docs" && page === 1
                ? {
                    "access-control-expose-headers": "link",
                    link: '<https://api.github.com/repos/octo/project/commits?sha=feature%2Fdocs&page=2&per_page=20>; rel="next"',
                  }
                : {},
          });
        }
        if (url.pathname.startsWith("/repos/octo/project/commits/")) {
          expect(url.searchParams.get("per_page")).toBe("100");
          const sha = url.pathname.split("/").at(-1),
            page = Number(url.searchParams.get("page"));
          if (![commitSha, parentSha].includes(sha))
            return route.fulfill({
              status: 404,
              json: { message: "Not Found" },
            });
          return route.fulfill({
            json: {
              ...summary(
                sha,
                sha === parentSha
                  ? "Parent baseline"
                  : "Feature commit 35\n\nPreserve <script>window.commitAttack=true</script> as text.",
              ),
              parents:
                sha === parentSha
                  ? []
                  : [
                      {
                        sha: parentSha,
                        html_url: `https://github.com/octo/project/commit/${parentSha}`,
                      },
                    ],
              stats: { additions: 2, deletions: 2, total: 4 },
              files:
                sha === parentSha
                  ? []
                  : page === 2
                    ? [{ ...modified, filename: "src/page-two.ts" }]
                    : changedFiles,
            },
            headers:
              sha === commitSha && page === 1
                ? {
                    "access-control-expose-headers": "link",
                    link: `<https://api.github.com/repos/octo/project/commits/${sha}?page=2&per_page=100>; rel="next"`,
                  }
                : {},
          });
        }
        if (url.pathname.includes("/contents/")) {
          const path = decodeURIComponent(url.pathname.split("/contents/")[1]);
          return route.fulfill({
            json: document(path, url.searchParams.get("ref")),
          });
        }
        if (url.pathname.endsWith("/contents"))
          return route.fulfill({ json: [] });
        if (url.pathname.includes("/git/trees/"))
          return route.fulfill({
            json: {
              sha: "c".repeat(40),
              truncated: false,
              tree: [
                { path: "old.txt", type: "blob", sha: "c".repeat(40) },
                { path: "src", type: "tree", sha: parentSha },
                { path: "src/main.ts", type: "blob", sha: "c".repeat(40) },
              ],
            },
          });
        if (url.pathname.endsWith("/readme"))
          return route.fulfill({ status: 404, json: {} });
        if (url.pathname.startsWith("/user/starred/"))
          return route.fulfill({ status: 404, json: {} });
        return route.fulfill({
          json: url.pathname.startsWith("/search/")
            ? { items: [], total_count: 0 }
            : [],
        });
      });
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
          .fill("commit-fixture-token");
        await page
          .getByRole("button", { name: "使用 Token 登录", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "登录", exact: true }),
        ).toHaveCount(0);
      }
      const active = page.locator("[data-route-active=true]");
      const list = () =>
        active.getByRole("region", { name: "提交记录", exact: true });
      const detail = () =>
        active.getByRole("region", { name: "提交详情", exact: true });
      const openList = async (ref = "feature/docs", extras = {}) =>
        page.goto(
          `${origin}/#/repo/octo/project?${new URLSearchParams({ tab: "commits", ref, ...extras })}`,
        );
      const fits = async () =>
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
      console.log(`${engine} ${scenario} ${width}: starting commit history`);
      await openList();
      await expect(
        list().getByRole("link", { name: "Feature commit 1", exact: true }),
      ).toBeVisible();
      await list()
        .getByRole("navigation", { name: "提交记录分页" })
        .getByRole("button", { name: "下一页" })
        .click();
      await expect(page).toHaveURL(/commitPage=2/);
      const selected = list().getByRole("link", {
        name: "Feature commit 35",
        exact: true,
      });
      await selected.scrollIntoViewIfNeeded();
      const listScroll = await active.evaluate((element) => element.scrollTop);
      await selected.click();
      await expect(
        detail().getByRole("heading", {
          name: "Feature commit 35",
          exact: true,
        }),
      ).toBeVisible();
      expect(new URLSearchParams(page.url().split("?")[1]).get("commit")).toBe(
        commitSha,
      );
      await expect(detail().getByText(/Preserve <script>/)).toBeVisible();
      expect(await page.evaluate(() => window.commitAttack)).toBeUndefined();
      await detail()
        .getByRole("button", { name: `复制提交 SHA ${commitSha.slice(0, 8)}` })
        .click();
      expect(await page.evaluate(() => window.commitClipboard)).toBe(commitSha);
      const modifiedArticle = detail()
        .locator("article")
        .filter({ has: page.locator("summary", { hasText: "src/main.ts" }) });
      await modifiedArticle.locator("summary").click();
      await expect(modifiedArticle.locator(".gp-diff-add")).toContainText(
        'const value = "after"',
      );
      await modifiedArticle
        .getByRole("link", { name: "查看此版本文件" })
        .click();
      await expect(active.locator(".gp-file-viewer")).toHaveAttribute(
        "aria-label",
        "main.ts",
      );
      expect(new URLSearchParams(page.url().split("?")[1]).get("ref")).toBe(
        commitSha,
      );
      await page.goBack();
      await expect(modifiedArticle.locator("details")).toHaveAttribute(
        "open",
        "",
      );
      const removed = detail()
        .locator("article")
        .filter({ has: page.locator("summary", { hasText: "old.txt" }) });
      await removed.locator("summary").click();
      await expect(
        removed.getByRole("link", { name: "查看删除前的文件" }),
      ).toHaveAttribute("href", new RegExp(`ref=${parentSha}`));
      await removed.getByRole("link", { name: "查看删除前的文件" }).click();
      await expect(active.locator(".gp-file-viewer")).toHaveAttribute(
        "aria-label",
        "old.txt",
      );
      await expect(active.locator(".gp-file-viewer pre code")).toContainText(
        "old text",
      );
      await page.goBack();
      const renamed = detail()
        .locator("article")
        .filter({
          has: page.locator("summary", { hasText: "docs/new-name.md" }),
        });
      await renamed.locator("summary").click();
      await expect(renamed).toContainText("docs/old-name.md");
      const binary = detail()
        .locator("article")
        .filter({
          has: page.locator("summary", { hasText: "images/logo.png" }),
        });
      await binary.locator("summary").click();
      await expect(binary).toContainText("此文件没有可显示的差异");
      await fits();
      await page.screenshot({
        path: `review-artifacts/commits-${engine}-${scenario}-${width}.png`,
        animations: "disabled",
      });
      await detail()
        .getByRole("navigation", { name: "变更文件分页" })
        .getByRole("button", { name: "下一页" })
        .click();
      await expect(detail().locator("summary")).toHaveCount(1);
      await expect(detail()).toContainText("src/page-two.ts");
      await detail()
        .getByRole("link", { name: parentSha.slice(0, 8), exact: true })
        .click();
      await expect(
        detail().getByRole("heading", { name: "Parent baseline" }),
      ).toBeVisible();
      await expect(detail()).toContainText("此提交没有可展示的文件改动。");
      await page.goBack();
      await expect(detail()).toContainText("src/page-two.ts");
      await detail()
        .getByRole("link", { name: "返回提交记录", exact: true })
        .click();
      await expect(page).toHaveURL(/commitPage=2/);
      await expect(page).not.toHaveURL(/commit=/);
      await expect
        .poll(() => active.evaluate((element) => element.scrollTop))
        .toBeCloseTo(listScroll, 0);
      await list().getByRole("combobox", { name: "提交记录分支" }).click();
      await page
        .locator(".arco-select-option")
        .filter({ hasText: /^release\/docs$/ })
        .click();
      await expect(
        list().getByRole("link", { name: "Release branch commit" }),
      ).toBeVisible();
      expect(
        new URLSearchParams(page.url().split("?")[1]).has("commitPage"),
      ).toBe(false);
      await fits();
      await openList("empty");
      await expect(list()).toContainText("暂无提交记录");
      await openList("unavailable");
      await expect(list()).toContainText("暂时无法加载");
      await openList("release/docs");
      await expect(
        list().getByRole("link", { name: "Release branch commit" }),
      ).toBeVisible();
      failRefresh = true;
      await list().getByRole("button", { name: "刷新", exact: true }).click();
      await expect(list().locator(".arco-alert")).toBeVisible();
      await expect(
        list().getByRole("link", { name: "Release branch commit" }),
      ).toBeVisible();
      expect(errors).toEqual([]);
      expect(
        requests.some(
          (url) =>
            url.includes(`/commits/${commitSha}`) && url.includes("page=2"),
        ),
      ).toBe(true);
      console.log(
        `${engine} ${scenario} ${width}: branch/list pagination, detail/parent, file pagination, renamed/deleted/binary changes, source return/scroll, SHA copy, empty/error/refresh retention and auth passed (${requests.length} read-only requests)`,
      );
      await context.close();
    }
  }
} catch (error) {
  await currentPage
    ?.screenshot({ path: `review-artifacts/commits-failure-${engine}.png` })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
