import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { TokenManager } from "../src/services/auth/TokenManager";
import { SecureStorage } from "../src/services/auth/SecureStorage";
import {
  readingFiles,
  recordReadingFile,
  readingKey,
  updateReadingFile,
  clearRecentFiles,
} from "../src/services/auth/ReadingLibrary";
import {
  cacheDocument,
  documentKey,
} from "../src/services/auth/OfflineWorkspace";
const entry = (path: string, favorite = false) => ({
  key: readingKey("octo/private", "feature/docs", path),
  repository: "octo/private",
  ref: "feature/docs",
  path,
  sha: "a".repeat(40),
  visitedAt: Date.now(),
  favorite,
});
beforeEach(async () => {
  await TokenManager.clearAll();
  await TokenManager.saveSession("token-a", "alice", "token");
  await TokenManager.saveSession("token-b", "bob", "token");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await TokenManager.clearAll();
});
it("encrypts file history, favorites and offline contents and restores them only for their source account", async () => {
  const item = entry("secret-reading.txt", true);
  await updateReadingFile("legacy:alice", item);
  const key = documentKey(item.repository, "file", `${item.ref}:${item.path}`);
  await cacheDocument("legacy:alice", {
    key,
    kind: "file",
    repository: item.repository,
    ref: item.ref,
    path: item.path,
    sha: item.sha,
    title: item.path,
    body: "private-offline-body",
    url: "https://github.com/octo/private",
  });
  await TokenManager.loadSession();
  expect(readingFiles("legacy:alice")[item.key]).toEqual(item);
  expect(readingFiles("legacy:bob")).toEqual({});
  expect(TokenManager.getWorkspace("legacy:alice").documents[key].body).toBe(
    "private-offline-body",
  );
  expect(TokenManager.getWorkspace("legacy:bob").documents).toEqual({});
  expect(JSON.stringify(localStorage)).not.toContain("secret-reading");
  expect(JSON.stringify(localStorage)).not.toContain("private-offline-body");
  await clearRecentFiles("legacy:alice");
  expect(readingFiles("legacy:alice")[item.key]).toBeTruthy();
  await updateReadingFile("legacy:alice", { ...item, favorite: false });
  await clearRecentFiles("legacy:alice");
  expect(readingFiles("legacy:alice")).toEqual({});
});
it("never claims a failed vault write succeeded and does not recreate a removed identity", async () => {
  vi.spyOn(SecureStorage, "update").mockRejectedValueOnce(
    new Error("disk unavailable"),
  );
  await expect(updateReadingFile("legacy:alice", entry("a"))).rejects.toThrow(
    "disk unavailable",
  );
  expect(readingFiles("legacy:alice")).toEqual({});
  await TokenManager.removeAccount("legacy:alice");
  await expect(updateReadingFile("legacy:alice", entry("a"))).rejects.toThrow(
    "来源账号",
  );
});
it("bounds guest history, keeps favorites and never writes guest content to disk", async () => {
  const write = vi.spyOn(SecureStorage, "update");
  await updateReadingFile(null, entry("favorite", true));
  for (let i = 0; i < 205; i++)
    await updateReadingFile(null, {
      ...entry(`file-${i}`),
      visitedAt: Date.now() + i,
    });
  expect(Object.keys(readingFiles(null))).toHaveLength(200);
  expect(readingFiles(null)[entry("favorite").key].favorite).toBe(true);
  expect(write).not.toHaveBeenCalled();
  await clearRecentFiles(null);
  expect(Object.keys(readingFiles(null))).toHaveLength(1);
  await updateReadingFile(null, entry("favorite"), true);
});

it("does not let a delayed recent-file write undo a concurrently saved favorite", async () => {
  const item = entry("favorite-race", true);
  await Promise.all([
    updateReadingFile("legacy:alice", item),
    recordReadingFile("legacy:alice", {
      ...item,
      visitedAt: item.visitedAt + 1,
    }),
  ]);
  expect(readingFiles("legacy:alice")[item.key].favorite).toBe(true);
  await Promise.all([
    updateReadingFile("legacy:alice", { ...item, favorite: false }),
    recordReadingFile("legacy:alice", {
      ...item,
      visitedAt: item.visitedAt + 2,
    }),
  ]);
  expect(readingFiles("legacy:alice")[item.key].favorite).toBe(false);
});
