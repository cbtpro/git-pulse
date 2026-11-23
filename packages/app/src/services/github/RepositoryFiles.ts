export type FileContext = {
  owner: string;
  name: string;
  ref: string;
  token: string | null;
  accountId?: string | null;
};
import { requestGitHub } from "./GitHubService";
import { repoApiPath, type RepoContent } from "./RepositoryService";

export const IMAGE_LIMIT = 8_000_000;
export const HIGHLIGHT_LIMIT = 100_000;
const imageTypes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};
const languages: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "scss",
  less: "css",
  html: "markup",
  htm: "markup",
  xml: "markup",
  svg: "markup",
  vue: "markup",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  yml: "yaml",
  yaml: "yaml",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  py: "python",
  rb: "ruby",
  rs: "rust",
  go: "go",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  cs: "csharp",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  diff: "diff",
  patch: "diff",
};
export const extension = (name: string) =>
  name.split(".").pop()?.toLowerCase() || "";
export const imageMime = (name: string) => imageTypes[extension(name)] || null;
export const isMarkdown = (name: string) =>
  /\.(md|markdown|mdown)$/i.test(name);
export const codeLanguage = (name: string) =>
  languages[extension(name)] || "text";
export const fileSize = (size: number) =>
  size < 1024
    ? `${size} B`
    : size < 1_048_576
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1_048_576).toFixed(1)} MB`;

/** Relative paths never escape the repository; encoded path segments are kept
 * separate from the ref so branches such as feature/docs remain unambiguous. */
export function relativeRepoPath(
  url: string,
  filePath: string,
): { path: string; hash: string } | null {
  if (!url || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(url)) return null;
  try {
    const base = new URL(
      `https://repository.invalid/${filePath.split("/").map(encodeURIComponent).join("/")}`,
    );
    const resolved = new URL(url, base);
    if (resolved.origin !== base.origin) return null;
    const path = resolved.pathname
      .slice(1)
      .split("/")
      .map(decodeURIComponent)
      .join("/");
    if (
      path.includes("\\") ||
      path.split("/").some((part) => part === "." || part === "..")
    )
      return null;
    return { path, hash: resolved.hash };
  } catch {
    return null;
  }
}

/** Use the authenticated API, not expiring download URLs or token query strings. */
export async function repositoryImage(
  owner: string,
  name: string,
  ref: string,
  file: RepoContent,
  token: string | null,
  signal: AbortSignal,
): Promise<Blob> {
  const mime = imageMime(file.name);
  if (!mime || file.size > IMAGE_LIMIT)
    throw new Error("图片超过预览限制（8 MB），请在 GitHub 查看。");
  if (file.encoding === "base64" && file.content !== undefined) {
    if (file.content.length > IMAGE_LIMIT * 1.5)
      throw new Error("图片超过预览限制（8 MB），请在 GitHub 查看。");
    const bytes = Uint8Array.from(
      atob(file.content.replace(/\s/g, "")),
      (char) => char.charCodeAt(0),
    );
    if (bytes.length > IMAGE_LIMIT)
      throw new Error("图片超过预览限制（8 MB），请在 GitHub 查看。");
    return new Blob([bytes], { type: mime });
  }
  if (file.path.split("/").some((part) => part === "." || part === ".."))
    throw new Error("文件路径无效");
  const { data } = await requestGitHub<Blob>(
    `${repoApiPath(owner, name)}/contents/${file.path.split("/").map(encodeURIComponent).join("/")}?${new URLSearchParams({ ref })}`,
    token,
    signal,
    {
      responseType: "blob",
      accept: "application/vnd.github.raw+json",
      maxBytes: IMAGE_LIMIT,
    },
  );
  return new Blob([data], { type: mime });
}
