import { requestGitHub, GitHubRequestError } from "./GitHubService";
import {
  decodeRepoText,
  repositories,
  repoApiPath,
  type RepoContent,
} from "./RepositoryService";

export interface TreeEntry {
  path: string;
  type: "tree" | "blob" | "commit";
  sha: string;
  size?: number;
  mode?: string;
}
export interface GitTree {
  sha: string;
  tree: TreeEntry[];
  truncated: boolean;
}
export interface FileCommit {
  sha: string;
  html_url: string;
  commit: { message: string; author: { name: string; date: string } };
}
export const repositoryBrowser = {
  async tree(
    owner: string,
    repo: string,
    ref: string,
    recursive: boolean,
    token: string | null,
    signal: AbortSignal,
  ) {
    const { data } = await requestGitHub<GitTree>(
      `${repoApiPath(owner, repo)}/git/trees/${encodeURIComponent(ref)}${recursive ? "?recursive=1" : ""}`,
      token,
      signal,
    );
    if (!Array.isArray(data.tree)) throw new Error("目录数据不可用，请重试。");
    return data;
  },
  history(
    owner: string,
    repo: string,
    ref: string,
    path: string,
    page: number,
    token: string | null,
    signal: AbortSignal,
  ) {
    return requestGitHub<FileCommit[]>(
      `${repoApiPath(owner, repo)}/commits?${new URLSearchParams({ sha: ref, path, page: String(page), per_page: "20" })}`,
      token,
      signal,
    );
  },
  async textAt(
    owner: string,
    repo: string,
    ref: string,
    path: string,
    token: string | null,
    signal: AbortSignal,
  ) {
    try {
      const file = await repositories.contents(
        owner,
        repo,
        ref,
        path,
        token,
        signal,
      );
      return {
        missing: false,
        text:
          Array.isArray(file) || /\.pdf$/i.test(file.name)
            ? null
            : decodeRepoText(file),
      };
    } catch (error) {
      if (error instanceof GitHubRequestError && error.status === 404) {
        // A misspelled branch or inaccessible repository is not an empty file.
        await requestGitHub(
          `${repoApiPath(owner, repo)}/commits/${encodeURIComponent(ref)}`,
          token,
          signal,
        );
        return { missing: true, text: "" };
      }
      throw error;
    }
  },
};
export async function repositoryBlob(
  owner: string,
  repo: string,
  file: RepoContent,
  token: string | null,
  signal: AbortSignal,
  limit = 20_000_000,
) {
  if (
    file.type !== "file" ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(file.sha)
  )
    throw new Error("文件版本无效，请刷新后重试。");
  if (file.size > limit)
    throw new Error("文件超过下载或预览限制（20 MB），请在 GitHub 查看。");
  if (file.encoding === "base64" && file.content !== undefined) {
    if (file.content.length > limit * 1.5)
      throw new Error("文件超过下载或预览限制（20 MB），请在 GitHub 查看。");
    const bytes = Uint8Array.from(
      atob(file.content.replace(/\s/g, "")),
      (char) => char.charCodeAt(0),
    );
    if (bytes.length > limit)
      throw new Error("文件超过下载或预览限制（20 MB），请在 GitHub 查看。");
    return new Blob([bytes]);
  }
  return (
    await requestGitHub<Blob>(
      `${repoApiPath(owner, repo)}/git/blobs/${file.sha}`,
      token,
      signal,
      {
        responseType: "blob",
        accept: "application/vnd.github.raw+json",
        maxBytes: limit,
      },
    )
  ).data;
}
export function fileLink(
  owner: string,
  repo: string,
  ref: string,
  path: string,
  start?: number,
  end?: number,
) {
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeURIComponent(ref)}/${path.split("/").map(encodeURIComponent).join("/")}${start ? `#L${start}${end && end > start ? `-L${end}` : ""}` : ""}`;
}
