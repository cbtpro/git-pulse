import { afterEach, expect, it, vi } from "vitest";
import {
  clearRepositoryReads,
  repositoryRead,
  isRepositoryRead,
} from "../src/services/github/RepositoryReadCache";
import {
  requestGitHub,
  invalidateGitHubQueryCache,
} from "../src/services/github/GitHubService";
const signal = () => new AbortController().signal;
afterEach(() => {
  clearRepositoryReads();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("coalesces reads and isolates caller cancellation, cancelling transport only after all readers leave", async () => {
  let complete!: (value: { data: string; hasNext: boolean }) => void;
  const load = vi.fn((transport: AbortSignal) => {
    expect(transport.aborted).toBe(false);
    return new Promise<{ data: string; hasNext: boolean }>((resolve) => {
      complete = resolve;
    });
  });
  const a = new AbortController(),
    b = new AbortController();
  const first = repositoryRead("same", a.signal, load),
    second = repositoryRead("same", b.signal, load);
  await Promise.resolve();
  const rejected = expect(first).rejects.toThrow();
  a.abort();
  await rejected;
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0][0].aborted).toBe(false);
  complete({ data: "contents", hasNext: false });
  expect((await second).data).toBe("contents");
  expect((await repositoryRead("same", signal(), load)).data).toBe("contents");
  expect(load).toHaveBeenCalledTimes(1);
  const abandoned = new AbortController();
  const pending = repositoryRead("other", abandoned.signal, load);
  await Promise.resolve();
  const rejection = expect(pending).rejects.toThrow();
  abandoned.abort();
  await rejection;
  expect(load.mock.calls[1][0].aborted).toBe(true);
  complete({ data: "late", hasNext: false });
});
it("refresh isolates new readers from old work and old completion cannot repopulate cache", async () => {
  let finish!: (value: { data: string; hasNext: boolean }) => void;
  const old = repositoryRead(
    "key",
    signal(),
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await Promise.resolve();
  clearRepositoryReads();
  const fresh = vi.fn(async () => ({ data: "fresh", hasNext: false }));
  expect((await repositoryRead("key", signal(), fresh)).data).toBe("fresh");
  finish({ data: "old", hasNext: false });
  expect((await old).data).toBe("old");
  expect((await repositoryRead("key", signal(), fresh)).data).toBe("fresh");
  expect(fresh).toHaveBeenCalledTimes(1);
});
it("expires entries, bounds the cache and does not retain errors or oversized data", async () => {
  vi.useFakeTimers();
  const load = vi.fn(async () => ({ data: "ok", hasNext: false }));
  await repositoryRead("key", signal(), load);
  vi.advanceTimersByTime(45001);
  await repositoryRead("key", signal(), load);
  expect(load).toHaveBeenCalledTimes(2);
  for (let i = 0; i < 81; i++) await repositoryRead(`k${i}`, signal(), load);
  await repositoryRead("key", signal(), load);
  expect(load).toHaveBeenCalledTimes(84);
  const failed = vi.fn(async () => {
    throw new Error("network");
  });
  await expect(repositoryRead("error", signal(), failed)).rejects.toThrow(
    "network",
  );
  await expect(repositoryRead("error", signal(), failed)).rejects.toThrow(
    "network",
  );
  expect(failed).toHaveBeenCalledTimes(2);
  const big = vi.fn(async () => ({
    data: "x".repeat(2_000_001),
    hasNext: false,
  }));
  await repositoryRead("big", signal(), big);
  await repositoryRead("big", signal(), big);
  expect(big).toHaveBeenCalledTimes(2);
});
it("separates identities at the actual HTTP boundary and honors explicit refresh", async () => {
  const fetcher = vi.fn(
    async (_url: unknown, options?: RequestInit) =>
      new Response(
        JSON.stringify({
          actor: new Headers(options?.headers).get("Authorization"),
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const path = "/repos/octo/project/contents/private.txt?ref=main";
  const first = await requestGitHub(path, "token-a", signal());
  expect((await requestGitHub(path, "token-b", signal())).data).not.toEqual(
    first.data,
  );
  expect((await requestGitHub(path, "token-a", signal())).data).toEqual(
    first.data,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
  invalidateGitHubQueryCache();
  await requestGitHub(path, "token-a", signal());
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(isRepositoryRead("/repos/a/b/contents?ref=main")).toBe(true);
  expect(isRepositoryRead("/repos/a/b/issues")).toBe(false);
});
