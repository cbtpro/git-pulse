import { afterEach, expect, it, vi } from "vitest";
import {
  commits,
  type CommitDetails,
} from "../src/services/github/CommitsService";
import { TokenManager } from "../src/services/auth/TokenManager";

const signal = () => new AbortController().signal;
const sha = "a".repeat(40);
const details: CommitDetails = {
  sha,
  html_url: `https://github.com/octo/project/commit/${sha}`,
  author: null,
  commit: { message: "Commit without a linked account", author: null },
  parents: [],
  stats: { additions: 1, deletions: 0, total: 1 },
  files: [
    {
      filename: "new.ts",
      status: "added",
      additions: 1,
      deletions: 0,
      changes: 1,
      patch: "@@ -0,0 +1 @@\n+const value = 1;",
    },
  ],
};
const response = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("encodes the chosen branch and pages history using source-account credentials", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    response([details], 200, {
      link: '<https://api.github.com/repos/octo/project/commits?page=3>; rel="next"',
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(TokenManager, "getToken").mockReturnValue("other-active-account");
  const result = await commits.list(
    "octo",
    "project",
    "feature/a & b",
    2,
    "source-account",
    signal(),
  );
  expect(result.data[0].sha).toBe(sha);
  expect(result.hasNext).toBe(true);
  expect(fetcher).toHaveBeenCalledWith(
    "https://api.github.com/repos/octo/project/commits?sha=feature%2Fa+%26+b&page=2&per_page=20",
    expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: "Bearer source-account",
      }),
    }),
  );
  expect(fetcher.mock.calls[0][1].method).toBeUndefined();
});

it("paginates changed files with JSON while preserving nullable author and parent metadata", async () => {
  const binary = {
    filename: "image.png",
    status: "added",
    additions: 0,
    deletions: 0,
    changes: 0,
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      response(details, 200, {
        link: `<https://api.github.com/repos/octo/project/commits/${sha}?page=2&per_page=100>; rel="next"`,
      }),
    )
    .mockResolvedValueOnce(response({ ...details, files: [binary] }));
  vi.stubGlobal("fetch", fetcher);
  const first = await commits.get(
    "octo",
    "project",
    sha,
    1,
    "source-account",
    signal(),
  );
  const second = await commits.get(
    "octo",
    "project",
    sha,
    2,
    "source-account",
    signal(),
  );
  expect(first.hasNext).toBe(true);
  expect(second.hasNext).toBe(false);
  expect(second.data.author).toBeNull();
  expect(second.data.parents).toEqual([]);
  expect(second.data.files).toEqual([binary]);
  expect(fetcher.mock.calls.map((call) => call[0])).toEqual([
    `https://api.github.com/repos/octo/project/commits/${sha}?page=1&per_page=100`,
    `https://api.github.com/repos/octo/project/commits/${sha}?page=2&per_page=100`,
  ]);
  expect(
    fetcher.mock.calls.every(
      (call) =>
        call[1].headers.Accept === "application/vnd.github+json" &&
        call[1].headers.Authorization === "Bearer source-account",
    ),
  ).toBe(true);
});

it("handles an empty repository without hiding missing branches, expired credentials or detail conflicts", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      response({ message: "Git Repository is empty." }, 409),
    )
    .mockResolvedValueOnce(response({}, 404))
    .mockResolvedValueOnce(response({}, 401))
    .mockResolvedValueOnce(response({}, 409));
  vi.stubGlobal("fetch", fetcher);
  expect(
    await commits.list("octo", "project", "main", 1, "source", signal()),
  ).toEqual({ data: [], hasNext: false });
  await expect(
    commits.list("octo", "project", "missing", 1, "source", signal()),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    commits.list("octo", "project", "main", 1, "source", signal()),
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    commits.get("octo", "project", sha, 1, "source", signal()),
  ).rejects.toMatchObject({ status: 409 });
});

it("allows guest public reads and reuses the active identity if credentials were omitted", async () => {
  const fetcher = vi.fn().mockImplementation(async () => response([]));
  vi.stubGlobal("fetch", fetcher);
  const token = vi.spyOn(TokenManager, "getToken").mockReturnValue(null);
  await commits.list("octo", "project", "main", 1, null, signal());
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBeUndefined();
  token.mockReturnValue("active-account");
  await commits.list("octo", "project", "main", 1, null, signal());
  expect(fetcher.mock.calls[1][1].headers.Authorization).toBe(
    "Bearer active-account",
  );
});

it("rejects invalid or abbreviated commit IDs before issuing a network request", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const value of [
    "main",
    "abcdef0",
    "../main",
    "a".repeat(41),
    "g".repeat(40),
  ])
    await expect(
      commits.get("octo", "project", value, 1, null, signal()),
    ).rejects.toThrow("提交标识无效");
  expect(fetcher).not.toHaveBeenCalled();
});

it("accepts SHA-256 identities and normalizes invalid pagination to the first page", async () => {
  const fetcher = vi.fn().mockResolvedValue(response(details));
  vi.stubGlobal("fetch", fetcher);
  await commits.get(
    "octo",
    "project",
    "B".repeat(64),
    Number.NaN,
    "source",
    signal(),
  );
  expect(String(fetcher.mock.calls[0][0])).toBe(
    `https://api.github.com/repos/octo/project/commits/${"B".repeat(64)}?page=1&per_page=100`,
  );
});

it("propagates request cancellation instead of reporting an empty history", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const controller = new AbortController();
  controller.abort();
  await expect(
    commits.list("octo", "project", "main", 1, "source", controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).not.toHaveBeenCalled();
});
