import { TokenManager } from "./TokenManager";
import type { ReadingFile } from "../../types/workspace";
let guest: Record<string, ReadingFile> = {};
export const readingKey = (repository: string, ref: string, path: string) =>
  `${repository.toLowerCase()}/${encodeURIComponent(ref)}/${encodeURIComponent(path)}`;
export function readingFiles(accountId: string | null) {
  return accountId ? TokenManager.getWorkspace(accountId).files : guest;
}
function trim(files: Record<string, ReadingFile>) {
  const entries = Object.values(files).sort(
    (a, b) =>
      Number(b.favorite) - Number(a.favorite) || b.visitedAt - a.visitedAt,
  );
  return Object.fromEntries(
    entries.slice(0, 200).map((entry) => [entry.key, entry]),
  );
}
/** Resolve favorite state inside the vault transaction, after preceding writes. */
export async function recordReadingFile(
  accountId: string | null,
  entry: Omit<ReadingFile, "favorite">,
) {
  const update = (files: Record<string, ReadingFile>) =>
    trim({
      ...files,
      [entry.key]: { ...entry, favorite: files[entry.key]?.favorite || false },
    });
  if (accountId)
    await TokenManager.updateWorkspace(accountId, (workspace) => ({
      ...workspace,
      files: update(workspace.files),
    }));
  else {
    guest = update(guest);
    window.dispatchEvent(
      new CustomEvent("gitpulse:workspace", { detail: null }),
    );
  }
}
export async function updateReadingFile(
  accountId: string | null,
  entry: ReadingFile,
  remove = false,
) {
  const update = (files: Record<string, ReadingFile>) => {
    if (
      !remove &&
      entry.favorite &&
      !files[entry.key]?.favorite &&
      Object.values(files).filter((item) => item.favorite).length >= 150
    )
      throw new Error("文件收藏已达 150 个，请先取消部分收藏。");
    const next = { ...files };
    if (remove) delete next[entry.key];
    else next[entry.key] = entry;
    return trim(next);
  };
  if (accountId)
    await TokenManager.updateWorkspace(accountId, (workspace) => ({
      ...workspace,
      files: update(workspace.files),
    }));
  else {
    guest = update(guest);
    window.dispatchEvent(
      new CustomEvent("gitpulse:workspace", { detail: null }),
    );
  }
}
export async function clearRecentFiles(accountId: string | null) {
  const keep = (files: Record<string, ReadingFile>) =>
    Object.fromEntries(
      Object.entries(files).filter(([, entry]) => entry.favorite),
    );
  if (accountId)
    await TokenManager.updateWorkspace(accountId, (workspace) => ({
      ...workspace,
      files: keep(workspace.files),
    }));
  else {
    guest = keep(guest);
    window.dispatchEvent(
      new CustomEvent("gitpulse:workspace", { detail: null }),
    );
  }
}
