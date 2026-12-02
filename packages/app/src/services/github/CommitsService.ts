import { GitHubRequestError, requestGitHub } from "./GitHubService";
import { repoApiPath } from "./RepositoryService";

interface CommitIdentity {
  name: string;
  date: string;
  email?: string;
}
interface CommitAccount {
  login: string;
  avatar_url: string;
}
export interface CommitSummary {
  sha: string;
  html_url: string;
  author: CommitAccount | null;
  committer?: CommitAccount | null;
  commit: {
    message: string;
    author: CommitIdentity | null;
    committer?: CommitIdentity | null;
  };
}
export interface CommitFile {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  /** Binary or oversized differences may not have a patch. */
  patch?: string;
}
export interface CommitDetails extends CommitSummary {
  parents: { sha: string; html_url: string }[];
  stats?: { additions: number; deletions: number; total: number };
  files?: CommitFile[];
}

const pageNumber = (page: number) =>
  Number.isSafeInteger(page) && page > 0 ? page : 1;

export const commits = {
  async list(
    owner: string,
    name: string,
    ref: string,
    page: number,
    token: string | null,
    signal: AbortSignal,
  ): Promise<{ data: CommitSummary[]; hasNext: boolean }> {
    const query = new URLSearchParams({
      sha: ref,
      page: String(pageNumber(page)),
      per_page: "20",
    });
    try {
      return await requestGitHub<CommitSummary[]>(
        `${repoApiPath(owner, name)}/commits?${query}`,
        token,
        signal,
      );
    } catch (error) {
      // GitHub reports an empty repository as a conflict for this list route.
      // A detail conflict must still surface, as do permission and branch errors.
      if (error instanceof GitHubRequestError && error.status === 409)
        return { data: [], hasNext: false };
      throw error;
    }
  },
  async get(
    owner: string,
    name: string,
    sha: string,
    page: number,
    token: string | null,
    signal: AbortSignal,
  ): Promise<{ data: CommitDetails; hasNext: boolean }> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha))
      throw new Error("提交标识无效，请从提交列表重新打开。");
    // GitHub's JSON response paginates files (up to 3,000), repeating commit
    // metadata on each page. Diff/patch media types do not support pagination.
    const query = new URLSearchParams({
      page: String(pageNumber(page)),
      per_page: "100",
    });
    return requestGitHub<CommitDetails>(
      `${repoApiPath(owner, name)}/commits/${encodeURIComponent(sha)}?${query}`,
      token,
      signal,
    );
  },
};
