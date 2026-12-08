import { isTauri, invoke } from "@tauri-apps/api/core";
import { TokenManager } from "../auth/TokenManager";
import { repositoryBlob } from "./RepositoryBrowser";
import type { RepoContent } from "./RepositoryService";
import type { FileContext } from "./RepositoryFiles";
import { copyText } from "../../utils/clipboard";
export async function downloadRepositoryFile(
  context: FileContext,
  file: RepoContent,
) {
  if (
    file.type !== "file" ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(file.sha)
  )
    throw new Error("文件版本无效，请刷新后重试。");
  if (file.size > 20_000_000)
    throw new Error("文件超过下载或预览限制（20 MB），请在 GitHub 查看。");
  if (isTauri()) {
    const token = context.token
      ? await TokenManager.refreshOAuthToken(
          context.token,
          new AbortController().signal,
        )
      : context.token;
    return invoke("repository_download", {
      owner: context.owner,
      repo: context.name,
      sha: file.sha,
      name: file.name,
      token,
    });
  }
  const blob = await repositoryBlob(
    context.owner,
    context.name,
    file,
    context.token,
    new AbortController().signal,
  );
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  // eslint-disable-next-line no-control-regex -- Remove filename control characters.
  link.download = file.name.replace(/[\\/\x00-\x1f]/g, "_");
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Called directly by the click handler to retain mobile user activation. */
export async function shareRepositoryFile(
  url: string,
  title: string,
): Promise<"shared" | "copied" | "cancelled"> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "name" in error &&
        error.name === "AbortError"
      )
        return "cancelled";
    }
  }
  await copyText(url);
  return "copied";
}
