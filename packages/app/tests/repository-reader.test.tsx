import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { findText, parseCsv } from "../src/services/github/FileReading";
import {
  fileLink,
  repositoryBlob,
  repositoryBrowser,
} from "../src/services/github/RepositoryBrowser";
import StructuredPreview from "../src/components/workspace/StructuredPreview";
import { CodeLines } from "../src/components/workspace/CodeLines";
import type { RepoContent } from "../src/services/github/RepositoryService";
const sha = "a".repeat(40);
const file: RepoContent = {
  name: "test.txt",
  path: "test.txt",
  type: "file",
  size: 4,
  sha,
  html_url: "",
  download_url: null,
};
afterEach(() => vi.unstubAllGlobals());
it("finds literal case-insensitive text with line offsets and bounds match count", () => {
  expect(findText("A[.]a\n[.]", "[.]")).toEqual([
    { line: 1, start: 1, end: 4 },
    { line: 2, start: 0, end: 3 },
  ]);
  expect(findText("AbC\nabc", "ABC").map((match) => match.line)).toEqual([
    1, 2,
  ]);
  expect(findText("x".repeat(6000), "x")).toHaveLength(5000);
  expect(findText("test", "")).toEqual([]);
  expect(findText("İx", "İ")).toEqual([{ line: 1, start: 0, end: 1 }]);
});
it("parses CSV quoted delimiters, escaped quotes, newlines and bounds rows and columns", () => {
  expect(parseCsv('a,b\r\n"one,two","say ""yes""\nnext"\r\n').rows).toEqual([
    ["a", "b"],
    ["one,two", 'say "yes"\nnext'],
  ]);
  expect(parseCsv('a\n"unfinished').error).toBe(true);
  expect(parseCsv("a\nb\nc", 2)).toEqual({
    rows: [["a"], ["b"]],
    truncated: true,
    error: false,
  });
  const many = parseCsv(
    Array.from({ length: 101 }, (_, i) => `${i}`).join(","),
  );
  expect(many.rows[0]).toHaveLength(100);
  expect(many.truncated).toBe(true);
});
it("filters CSV and keeps JSON children collapsed until opened, escaping stored HTML", async () => {
  const { rerender, container } = render(
    <StructuredPreview kind="csv" text={"Name,Value\nAlice,1\nBob,2"} />,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "筛选表格" }), {
    target: { value: "bob" },
  });
  expect(screen.queryByText("Alice")).toBeNull();
  expect(screen.getByText("Bob")).toBeTruthy();
  rerender(
    <StructuredPreview
      key="json"
      kind="json"
      text={'{"nested":{"html":"<script>attack()</script>"}}'}
    />,
  );
  const child = container.querySelectorAll("details")[1];
  expect(child.open).toBe(false);
  expect(screen.queryByText(/attack/)).toBeNull();
  child.open = true;
  fireEvent(child, new Event("toggle"));
  await waitFor(() => expect(container.textContent).toContain("attack"));
  expect(container.querySelector("script")).toBeNull();
});
it("bounds rendered code lines and moves the window when selecting a distant line", async () => {
  const text = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join(
    "\n",
  );
  const { container, rerender } = render(
    <CodeLines text={text} name="large.txt" selection={{ start: 1, end: 1 }} />,
  );
  expect(container.querySelectorAll("[data-code-line]")).toHaveLength(1000);
  rerender(
    <CodeLines
      text={text}
      name="large.txt"
      selection={{ start: 4500, end: 4501 }}
    />,
  );
  await waitFor(() =>
    expect(
      container.querySelector('[data-code-line="4500"].is-selected'),
    ).toBeTruthy(),
  );
  expect(container.querySelectorAll("[data-code-line]")).toHaveLength(1000);
  expect(fileLink("octo", "project", "feature/docs", "a b/你好.ts", 2, 5)).toBe(
    "https://github.com/octo/project/blob/feature%2Fdocs/a%20b/%E4%BD%A0%E5%A5%BD.ts#L2-L5",
  );
});
it("binds blob downloads to SHA, credentials and byte limits", async () => {
  const fetcher = vi.fn(async () => new Response("body"));
  vi.stubGlobal("fetch", fetcher);
  const blob = await repositoryBlob(
    "octo",
    "project",
    file,
    "fixture",
    new AbortController().signal,
  );
  expect(blob.size).toBe(4);
  expect(String(fetcher.mock.calls[0][0])).toContain(`/git/blobs/${sha}`);
  expect(
    new Headers(fetcher.mock.calls[0][1]?.headers).get("Authorization"),
  ).toBe("Bearer fixture");
  await expect(
    repositoryBlob(
      "octo",
      "project",
      { ...file, sha: "a".repeat(41) },
      null,
      new AbortController().signal,
    ),
  ).rejects.toThrow("版本无效");
  await expect(
    repositoryBlob(
      "octo",
      "project",
      { ...file, size: 20_000_001 },
      null,
      new AbortController().signal,
    ),
  ).rejects.toThrow("20 MB");
  await expect(
    repositoryBlob(
      "octo",
      "project",
      file,
      null,
      new AbortController().signal,
      2,
    ),
  ).rejects.toThrow();
});
it("does not misrepresent an invalid comparison branch as an empty file", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("{}", { status: 404 }))
    .mockResolvedValueOnce(new Response("{}", { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    repositoryBrowser.textAt(
      "octo",
      "project",
      "typo",
      "missing.ts",
      "fixture",
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(String(fetcher.mock.calls[1][0])).toContain("/commits/typo");
  fetcher
    .mockResolvedValueOnce(new Response("{}", { status: 404 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ sha })));
  expect(
    await repositoryBrowser.textAt(
      "octo",
      "project",
      "valid",
      "missing.ts",
      "fixture",
      new AbortController().signal,
    ),
  ).toEqual({ missing: true, text: "" });
});

it("keeps empty quoted CSV cells and later rows when columns exceed the preview limit", () => {
  expect(parseCsv('""').rows).toEqual([[""]]);
  const columns = Array.from({ length: 101 }, (_, i) => `${i}`).join(",");
  const parsed = parseCsv(`${columns}\n${columns}`);
  expect(parsed.truncated).toBe(true);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows.every((row) => row.length === 100)).toBe(true);
});

it("treats an ASCII-only PDF as a document rather than comparable text", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ...file,
            name: "manual.pdf",
            path: "manual.pdf",
            encoding: "base64",
            content: btoa("%PDF-1.4\nASCII document"),
          }),
        ),
    ),
  );
  expect(
    await repositoryBrowser.textAt(
      "octo",
      "project",
      "main",
      "manual.pdf",
      "fixture",
      new AbortController().signal,
    ),
  ).toEqual({ missing: false, text: null });
});
