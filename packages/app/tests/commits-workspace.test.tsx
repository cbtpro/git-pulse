import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { CommitsWorkspace } from "../src/components/workspace/CommitsWorkspace";
import {
  RepositoryContext,
  type RepositoryContextValue,
} from "../src/components/workspace/RepositoryContext";
import { GitHubRequestError } from "../src/services/github/GitHubService";
const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  branches: vi.fn(),
}));
vi.mock("../src/services/github/CommitsService", () => ({ commits: api }));
vi.mock("../src/services/github/RepositoryService", async (original) => ({
  ...(await original<
    typeof import("../src/services/github/RepositoryService")
  >()),
  repositories: { branches: api.branches },
}));
const sha = "a".repeat(40),
  parent = "b".repeat(40);
const item = {
  sha,
  html_url: `https://github.com/octo/project/commit/${sha}`,
  author: null,
  commit: {
    message: "Improve reader\n\nDetailed explanation",
    author: { name: "Commit author", date: "2026-12-01T00:00:00Z" },
  },
  parents: [{ sha: parent, html_url: "" }],
  stats: { additions: 2, deletions: 1, total: 3 },
  files: [],
};
const context = {
  owner: "octo",
  name: "project",
  repo: { full_name: "octo/project", default_branch: "main" },
  token: "source-token",
  accountId: "account/1",
  username: "octo",
  onShowLogin: vi.fn(),
} as unknown as RepositoryContextValue;
function Location() {
  const value = useLocation();
  return (
    <output data-testid="location">{value.pathname + value.search}</output>
  );
}
function mount(query: string) {
  return render(
    <MemoryRouter initialEntries={[`/repo/octo/project?${query}`]}>
      <RepositoryContext.Provider value={context}>
        <CommitsWorkspace />
        <Location />
      </RepositoryContext.Provider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  api.branches.mockResolvedValue({ data: [{ name: "main" }], hasNext: false });
  api.list.mockResolvedValue({ data: [item], hasNext: true });
  api.get.mockResolvedValue({ data: item, hasNext: false });
});
it("preserves the exact unqualified list URL and source account on detail and return", async () => {
  const query = "tab=commits&commitPage=2&account=account%2F1";
  mount(query);
  fireEvent.click(await screen.findByRole("link", { name: "Improve reader" }));
  expect(
    await screen.findByRole("heading", { name: "Improve reader" }),
  ).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith(
    "octo",
    "project",
    sha,
    1,
    "source-token",
    expect.any(AbortSignal),
  );
  expect(screen.getByText("Commit author")).toBeTruthy();
  const back = screen.getByRole("link", { name: "返回提交记录" });
  expect(back.getAttribute("href")).toBe(`/repo/octo/project?${query}`);
  fireEvent.click(back);
  await screen.findByRole("link", { name: "Improve reader" });
  expect(screen.getByTestId("location").textContent).toBe(
    `/repo/octo/project?${query}`,
  );
});
it("uses the parent revision for removed files, current revision for renamed files and keeps unsafe patch text inert", async () => {
  api.get.mockResolvedValue({
    data: {
      ...item,
      files: [
        {
          filename: "old.ts",
          status: "removed",
          additions: 0,
          deletions: 1,
          patch: "-<script>window.attack=true</script>",
        },
        {
          filename: "new name.ts",
          previous_filename: "previous.ts",
          status: "renamed",
          additions: 1,
          deletions: 0,
          patch: "+safe",
        },
        { filename: "image.png", status: "added", additions: 0, deletions: 0 },
      ],
    },
    hasNext: false,
  });
  const { container } = mount(`tab=commits&commit=${sha}&account=account%2F1`);
  await screen.findByText("old.ts");
  for (const details of container.querySelectorAll("details")) {
    details.open = true;
    fireEvent(details, new Event("toggle"));
  }
  const removed = await screen.findByRole("link", { name: "查看删除前的文件" });
  expect(removed.getAttribute("href")).toBe(
    `/repo/octo/project?ref=${parent}&path=old.ts&account=account%2F1`,
  );
  expect(
    screen
      .getAllByRole("link", { name: "查看此版本文件" })[0]
      .getAttribute("href"),
  ).toContain(`ref=${sha}&path=new+name.ts`);
  expect(screen.getByText(/previous.ts/)).toBeTruthy();
  expect(screen.getByText(/可能是二进制文件/)).toBeTruthy();
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain(
    "<script>window.attack=true</script>",
  );
});
it("renders patches incrementally and preserves list context during file pagination", async () => {
  api.get.mockResolvedValue({
    data: {
      ...item,
      files: [
        {
          filename: "big.txt",
          status: "modified",
          additions: 900,
          deletions: 0,
          patch: Array.from({ length: 900 }, (_, i) => `+${i}`).join("\n"),
        },
      ],
    },
    hasNext: true,
  });
  const { container } = mount(
    `tab=commits&commit=${sha}&commitPage=3&ref=feature%2Fdocs`,
  );
  await screen.findByText("big.txt");
  const details = container.querySelector("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() =>
    expect(container.querySelectorAll("pre code > span")).toHaveLength(400),
  );
  fireEvent.click(screen.getByRole("button", { name: /显示更多/ }));
  expect(container.querySelectorAll("pre code > span")).toHaveLength(800);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      "octo",
      "project",
      sha,
      2,
      "source-token",
      expect.any(AbortSignal),
    ),
  );
  expect(
    screen.getByRole("link", { name: "返回提交记录" }).getAttribute("href"),
  ).toBe("/repo/octo/project?tab=commits&commitPage=3&ref=feature%2Fdocs");
});
it("offers authentication recovery on a permission failure instead of treating it as an empty history", async () => {
  api.list.mockRejectedValue(
    new GitHubRequestError("登录凭证已失效，请重新登录", 401),
  );
  mount("tab=commits");
  fireEvent.click(await screen.findByRole("button", { name: "重新登录" }));
  expect(context.onShowLogin).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("暂无提交记录")).toBeNull();
});
