import { afterEach, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: native.invoke,
}));
import {
  downloadRepositoryFile,
  shareRepositoryFile,
} from "../src/services/github/RepositoryDelivery";
const context = {
  owner: "octo",
  name: "project",
  ref: "main",
  token: "fixture",
};
const file = {
  type: "file" as const,
  name: "example.pdf",
  path: "example.pdf",
  sha: "b".repeat(40),
  size: 100,
  html_url: "",
  download_url: null,
};
afterEach(() => vi.restoreAllMocks());
it("hands only a validated repository blob to the native download bridge, including source-account credentials", async () => {
  await downloadRepositoryFile(context, file);
  expect(native.invoke).toHaveBeenCalledWith("repository_download", {
    owner: "octo",
    repo: "project",
    sha: file.sha,
    name: file.name,
    token: "fixture",
  });
  await expect(
    downloadRepositoryFile(context, { ...file, size: 20_000_001 }),
  ).rejects.toThrow("20 MB");
  await expect(
    downloadRepositoryFile(context, { ...file, sha: "../main" }),
  ).rejects.toThrow("版本无效");
  expect(native.invoke).toHaveBeenCalledTimes(1);
});
it("uses native-capable web share directly and treats cancellation as cancellation", async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: share,
  });
  expect(
    await shareRepositoryFile("https://github.com/octo/project", "Example"),
  ).toBe("shared");
  expect(share).toHaveBeenCalledWith({
    title: "Example",
    url: "https://github.com/octo/project",
  });
  share.mockRejectedValue(new DOMException("User cancelled", "AbortError"));
  expect(
    await shareRepositoryFile("https://github.com/octo/project", "Example"),
  ).toBe("cancelled");
  Reflect.deleteProperty(navigator, "share");
});
