import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { RepositoryFileViewer } from "../src/components/workspace/RepositoryFileViewer";
import RepositoryMarkdown from "../src/components/workspace/RepositoryMarkdown";
import {
  repositoryImage,
  relativeRepoPath,
  IMAGE_LIMIT,
} from "../src/services/github/RepositoryFiles";
import type { RepoContent } from "../src/services/github/RepositoryService";

const context = {
  owner: "octo",
  name: "project",
  ref: "feature/docs",
  token: "fixture-token",
  accountId: "account1",
};
const file = (name: string, text: string): RepoContent => ({
  type: "file",
  name,
  path: `docs/${name}`,
  sha: "sha",
  size: new TextEncoder().encode(text).length,
  encoding: "base64",
  content: btoa(String.fromCharCode(...new TextEncoder().encode(text))),
  html_url: "https://github.com/octo/project",
  download_url: null,
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("switches Markdown preview and exact source without executing repository HTML", async () => {
  const markdown =
    "# 你好\n\n<script>window.attacked = true</script>\n\n[Next](../src/main.ts)\n\n| A | B |\n| - | - |\n| 1 | 2 |";
  const { container } = render(
    <MemoryRouter>
      <RepositoryFileViewer
        context={context}
        file={file("README.md", markdown)}
      />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("heading", { name: "你好" })).toBeTruthy();
  expect(container.querySelector("script")).toBeNull();
  expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe(
    "/repo/octo/project?ref=feature%2Fdocs&path=src%2Fmain.ts&account=account1",
  );
  expect(container.querySelector("table")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "源码", exact: true }));
  expect(container.querySelector("pre code")?.textContent).toBe(markdown);
  fireEvent.click(screen.getByRole("button", { name: "预览", exact: true }));
  expect(await screen.findByRole("heading", { name: "你好" })).toBeTruthy();
});

it("highlights code, wraps long lines, and preserves raw source including whitespace", async () => {
  const source = 'const value: string = "你好";\n\t// next\n';
  const { container } = render(
    <MemoryRouter>
      <RepositoryFileViewer context={context} file={file("main.ts", source)} />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(container.querySelector(".token.keyword")).toBeTruthy(),
  );
  fireEvent.click(screen.getByRole("button", { name: "自动换行" }));
  expect(container.querySelector("pre")?.classList.contains("is-wrapped")).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "源码", exact: true }));
  expect(container.querySelector("pre code")?.textContent).toBe(source);
});

it("uses safe text fallback for long files and distinguishes binary and empty content", async () => {
  const { container, rerender } = render(
    <MemoryRouter>
      <RepositoryFileViewer
        context={context}
        file={file("big.ts", "x".repeat(100001))}
      />
    </MemoryRouter>,
  );
  expect(
    screen.getByText("文件内容较长，已使用纯文本显示以保持流畅。"),
  ).toBeTruthy();
  expect(container.querySelector(".gp-code-highlight")).toBeNull();
  rerender(
    <MemoryRouter>
      <RepositoryFileViewer
        key="binary"
        context={context}
        file={file("data.bin", "\0binary")}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "源码", exact: true }));
  expect(screen.getByText("二进制文件没有可显示的文本源码。")).toBeTruthy();
  rerender(
    <MemoryRouter>
      <RepositoryFileViewer
        key="empty"
        context={context}
        file={file("empty.txt", "")}
      />
    </MemoryRouter>,
  );
  expect(screen.getByText("此文件为空。")).toBeTruthy();
});

it("resolves repository-relative assets without treating external URLs as repository paths", () => {
  expect(relativeRepoPath("../assets/a%20b.svg", "docs/README.md")).toEqual({
    path: "assets/a b.svg",
    hash: "",
  });
  expect(relativeRepoPath("./usage.md#install", "docs/README.md")).toEqual({
    path: "docs/usage.md",
    hash: "#install",
  });
  for (const value of [
    "https://example.com/a",
    "//example.com/a",
    "javascript:alert(1)",
    "data:text/html,bad",
  ])
    expect(relativeRepoPath(value, "README.md")).toBeNull();
});

it("loads embedded images without a network request and larger images through the authenticated API", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
  vi.stubGlobal("fetch", fetcher);
  const embedded = file(
    "logo.svg",
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
  );
  expect(
    (
      await repositoryImage(
        "octo",
        "project",
        "feature/docs",
        embedded,
        context.token,
        new AbortController().signal,
      )
    ).type,
  ).toBe("image/svg+xml");
  expect(fetcher).not.toHaveBeenCalled();
  await repositoryImage(
    "octo",
    "project",
    "feature/docs",
    {
      ...embedded,
      name: "a b.png",
      path: "images/a b.png",
      size: 2_000_000,
      encoding: "none",
      content: "",
    },
    context.token,
    new AbortController().signal,
  );
  expect(fetcher).toHaveBeenCalledWith(
    "https://api.github.com/repos/octo/project/contents/images/a%20b.png?ref=feature%2Fdocs",
    expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: "Bearer fixture-token",
        Accept: "application/vnd.github.raw+json",
      }),
    }),
  );
  await expect(
    repositoryImage(
      "octo",
      "project",
      "main",
      { ...embedded, size: IMAGE_LIMIT + 1 },
      context.token,
      new AbortController().signal,
    ),
  ).rejects.toThrow("8 MB");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("bounds raw image response bytes even when metadata understates its size", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(new Uint8Array(IMAGE_LIMIT + 1))),
  );
  await expect(
    repositoryImage(
      "octo",
      "project",
      "main",
      { ...file("large.png", ""), encoding: "none" },
      context.token,
      new AbortController().signal,
    ),
  ).rejects.toThrow();
});

it("releases decoded image URLs when switching to source or leaving the viewer", async () => {
  const createObjectURL = vi.fn().mockReturnValue("blob:fixture-image");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }),
  );
  const { unmount } = render(
    <MemoryRouter>
      <RepositoryFileViewer
        context={context}
        file={file("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>')}
      />
    </MemoryRouter>,
  );
  expect(
    (await screen.findByRole("img", { name: "icon.svg" })).getAttribute("src"),
  ).toBe("blob:fixture-image");
  fireEvent.click(screen.getByRole("button", { name: "源码", exact: true }));
  expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "预览", exact: true }));
  await screen.findByRole("img", { name: "icon.svg" });
  unmount();
  expect(revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("keeps document anchors inside the current page and strips unsafe links and handlers", () => {
  const scroll = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  const { container } = render(
    <MemoryRouter>
      <RepositoryMarkdown
        context={context}
        path="README.md"
        text={
          '# Intro\n\n[Jump](#intro)\n\n[Bad](javascript:alert%281%29)\n\n<img src="https://example.com/image.png" onerror="alert(1)" />'
        }
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Jump" }));
  expect(scroll).toHaveBeenCalled();
  expect(container.querySelector("[onerror]")).toBeNull();
  expect(container.innerHTML).not.toContain("javascript:");
});

it("preserves raw HTML preformatted text and nested code when enhancing Markdown code blocks", async () => {
  const { container } = render(
    <MemoryRouter>
      <RepositoryMarkdown
        context={context}
        path="README.md"
        text={
          "<pre>  raw 你好\nnext</pre>\n\n<pre><code><span>nested</span> text</code></pre>"
        }
      />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(container.querySelectorAll("pre code")).toHaveLength(2),
  );
  expect(container.querySelectorAll("pre code")[0].textContent).toBe(
    "  raw 你好\nnext",
  );
  expect(container.querySelectorAll("pre code")[1].textContent).toBe(
    "nested text",
  );
});
