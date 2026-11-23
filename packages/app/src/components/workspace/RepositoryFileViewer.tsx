import { lazy, Suspense, useMemo, useState, useRef, useEffect } from "react";
import { Button, Message, Spin } from "@arco-design/web-react";
import {
  Code2,
  Copy,
  Eye,
  WrapText,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  History,
  Download,
  Share2,
  Bookmark,
} from "lucide-react";
import { useTranslation } from "../../i18n";
import {
  decodeRepoText,
  type RepoContent,
} from "../../services/github/RepositoryService";
import {
  codeLanguage,
  fileSize,
  HIGHLIGHT_LIMIT,
  IMAGE_LIMIT,
  imageMime,
  isMarkdown,
} from "../../services/github/RepositoryFiles";
import { copyText } from "../../utils/clipboard";
import { RepositoryImage, type FileContext } from "./RepositoryImage";
import "./repository-files.css";
import { useSearchParams } from "react-router-dom";
import { useReaderStore } from "../../stores/readerStore";
import { useReaderMode } from "./ReaderMode";
import { CodeLines } from "./CodeLines";
import { FileTextTools } from "./FileTextTools";
import { useAccountWorkspace } from "../../hooks/useAccountWorkspace";
import { useOfflineSnapshot } from "../../hooks/useOfflineWorkspace";
import { documentKey } from "../../services/auth/OfflineWorkspace";
import {
  readingFiles,
  readingKey,
  recordReadingFile,
  updateReadingFile,
} from "../../services/auth/ReadingLibrary";
import { fileLink } from "../../services/github/RepositoryBrowser";
import {
  downloadRepositoryFile,
  shareRepositoryFile,
} from "../../services/github/RepositoryDelivery";
import { useWorkspaceAction } from "../../hooks/useWorkspaceAction";
import { TokenManager } from "../../services/auth/TokenManager";

const CodePreview = lazy(() => import("./CodePreview"));
const RepositoryMarkdown = lazy(() => import("./RepositoryMarkdown"));

const StructuredPreview = lazy(() => import("./StructuredPreview"));
const PdfPreview = lazy(() => import("./PdfPreview"));
const FileHistory = lazy(() => import("./FileHistory"));

export function RepositoryFileViewer({
  file,
  context,
}: {
  file: RepoContent;
  context: FileContext;
}) {
  const { t } = useTranslation();
  const text = useMemo(
    () => (/\.pdf$/i.test(file.name) ? null : decodeRepoText(file)),
    [file],
  );
  const image = imageMime(file.name);
  const markdown = isMarkdown(file.name);
  const structured = /\.csv$/i.test(file.name)
    ? "csv"
    : /\.json$/i.test(file.name)
      ? "json"
      : null;
  const pdf = /\.pdf$/i.test(file.name);
  const [historyOpen, setHistoryOpen] = useState(false);
  const action = useWorkspaceAction();
  const [readingError, setReadingError] = useState("");
  const accountId = context.accountId || null;
  useAccountWorkspace(accountId);
  const repository = `${context.owner}/${context.name}`;
  const key = readingKey(repository, context.ref, file.path);
  const entry = readingFiles(accountId)[key];
  const url = fileLink(context.owner, context.name, context.ref, file.path);
  const offlineMessage = useOfflineSnapshot(
    accountId && TokenManager.getAccount(accountId) ? accountId : null,
    text !== null
      ? {
          key: documentKey(repository, "file", `${context.ref}:${file.path}`),
          repository,
          kind: "file",
          ref: context.ref,
          path: file.path,
          sha: file.sha,
          title: file.path,
          body: text,
          url,
        }
      : null,
  );
  useEffect(() => {
    if (accountId && !TokenManager.getAccount(accountId)) return;
    const timer = setTimeout(() => {
      void recordReadingFile(accountId, {
        key,
        repository,
        ref: context.ref,
        path: file.path,
        sha: file.sha,
        visitedAt: Date.now(),
      }).catch(() => setReadingError("阅读记录保存失败，请检查本地存储。"));
    }, 600);
    return () => clearTimeout(timer);
  }, [accountId, key, repository, context.ref, file.path, file.sha]);
  const [params] = useSearchParams();
  const initialLine = Math.max(
    0,
    Math.min(
      text?.split("\n").length || 0,
      Math.floor(Number(params.get("line"))) || 0,
    ),
  );
  const [mode, setMode] = useState(initialLine ? "source" : "preview");
  const { wrap, zoom, fontSize, update: updatePreferences } = useReaderStore();
  const setWrap = (wrap: boolean) => updatePreferences({ wrap });
  const setZoom = (zoom: string) =>
    updatePreferences({ zoom: zoom as "fit" | "1" | "2" });
  const { focus, setFocus } = useReaderMode();
  const root = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState({
    start: initialLine,
    end: Math.max(
      initialLine,
      Math.min(
        text?.split("\n").length || 0,
        Math.floor(Number(params.get("endLine"))) || initialLine,
      ),
    ),
  });
  const selectLine = (line: number, range: boolean) =>
    setSelection(
      range && selection.start
        ? {
            start: Math.min(selection.start, line),
            end: Math.max(selection.start, line),
          }
        : { start: line, end: line },
    );
  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
  }>();
  const large =
    text !== null &&
    !structured &&
    (text.length > HIGHLIGHT_LIMIT || text.split("\n").length > 2500);
  const source =
    mode === "source" ||
    (!image && !structured && !pdf && (!markdown || large));
  const lines = text === "" ? 0 : text?.split("\n").length;
  const codeOptions = {
    text: text || "",
    name: file.name,
    wrap,
    query,
    selection,
    onSelect: selectLine,
  };
  const plain = <CodeLines {...codeOptions} />;
  return (
    <section
      ref={root}
      className="gp-file-viewer"
      aria-label={file.name}
      style={{ "--gp-reader-font": `${fontSize}px` } as React.CSSProperties}
    >
      <div className="gp-file-viewer-toolbar">
        <div
          className="gp-file-modes"
          role="group"
          aria-label={t("文件显示方式")}
        >
          <Button
            type={mode === "preview" ? "primary" : "secondary"}
            icon={<Eye size={15} />}
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
          >
            {t("预览")}
          </Button>
          <Button
            type={mode === "source" ? "primary" : "secondary"}
            icon={<Code2 size={15} />}
            aria-pressed={mode === "source"}
            onClick={() => setMode("source")}
          >
            {t("源码")}
          </Button>
        </div>
        <span className="gp-file-meta">
          {fileSize(file.size)}
          {lines !== undefined
            ? ` · ${t("{{count}} 行", { count: lines })}`
            : ""}
          {!image && !markdown && codeLanguage(file.name) !== "text"
            ? ` · ${codeLanguage(file.name)}`
            : ""}
        </span>
        {text !== null && (
          <div className="gp-file-actions">
            {source && (
              <Button
                size="small"
                icon={<WrapText size={15} />}
                aria-pressed={wrap}
                onClick={() => setWrap(!wrap)}
              >
                {t("自动换行")}
              </Button>
            )}
            <Button
              size="small"
              icon={<Copy size={15} />}
              onClick={() => {
                void copyText(text).then(
                  () => Message.success(t("已复制")),
                  () => Message.error(t("复制失败，请手动复制")),
                );
              }}
            >
              {t("复制源码")}
            </Button>
          </div>
        )}
      </div>
      <div className="gp-reader-toolbar">
        <Button
          icon={focus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          aria-pressed={focus}
          onClick={() => setFocus(!focus)}
        >
          {t(focus ? "退出专注阅读" : "专注阅读")}
        </Button>
        <Button
          icon={<Minus size={14} />}
          aria-label={t("缩小字号")}
          disabled={fontSize <= 12}
          onClick={() => updatePreferences({ fontSize: fontSize - 1 })}
        />
        <span>{fontSize}px</span>
        <Button
          icon={<Plus size={14} />}
          aria-label={t("增大字号")}
          disabled={fontSize >= 22}
          onClick={() => updatePreferences({ fontSize: fontSize + 1 })}
        />
      </div>
      <div className="gp-reader-toolbar">
        <Button
          icon={<History size={15} />}
          onClick={() => setHistoryOpen(true)}
        >
          {t("文件历史")}
        </Button>
        <Button
          loading={action.busy}
          icon={<Download size={15} />}
          onClick={() =>
            void action.run(() => downloadRepositoryFile(context, file))
          }
        >
          {t("下载文件")}
        </Button>
        <Button
          icon={<Share2 size={15} />}
          onClick={() => {
            void shareRepositoryFile(url, file.path).then(
              (result) => {
                if (result === "copied") Message.success(t("已复制"));
              },
              () => Message.error(t("分享失败，请重试")),
            );
          }}
        >
          {t("分享文件")}
        </Button>
        <Button
          aria-pressed={Boolean(entry?.favorite)}
          icon={
            <Bookmark
              size={15}
              fill={entry?.favorite ? "currentColor" : "none"}
            />
          }
          loading={action.busy}
          onClick={() =>
            void action.run(() =>
              updateReadingFile(accountId, {
                key,
                repository,
                ref: context.ref,
                path: file.path,
                sha: file.sha,
                visitedAt: Date.now(),
                favorite: !entry?.favorite,
              }),
            )
          }
        >
          {t(entry?.favorite ? "取消文件收藏" : "收藏文件")}
        </Button>
      </div>
      {readingError && <p role="status">{t(readingError)}</p>}
      {offlineMessage && (
        <p role="status" className="gp-file-meta">
          {t(offlineMessage)}
        </p>
      )}
      {historyOpen && (
        <Suspense fallback={<Spin />}>
          <FileHistory
            context={context}
            path={file.path}
            onClose={() => setHistoryOpen(false)}
          />
        </Suspense>
      )}
      {text !== null && source && (
        <FileTextTools
          text={text}
          context={context}
          path={file.path}
          root={root}
          query={query}
          onQuery={(value) => {
            setQuery(value);
            if (value) setMode("source");
          }}
          selection={selection}
          onSelect={setSelection}
        />
      )}
      {mode === "preview" && pdf ? (
        <Suspense fallback={<Spin />}>
          <PdfPreview file={file} context={context} />
        </Suspense>
      ) : mode === "preview" && image ? (
        file.size > IMAGE_LIMIT ? (
          <p className="gp-file-notice">
            {t("图片超过预览限制（8 MB），请在 GitHub 查看。")}
          </p>
        ) : (
          <>
            <div className="gp-image-toolbar">
              <div role="group" aria-label={t("图片缩放")}>
                {[
                  ["fit", t("适应宽度")],
                  ["1", "100%"],
                  ["2", "200%"],
                ].map(([value, label]) => (
                  <Button
                    key={value}
                    size="small"
                    aria-pressed={zoom === value}
                    type={zoom === value ? "primary" : "secondary"}
                    onClick={() => setZoom(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              {dimensions && (
                <span className="gp-file-meta">
                  {dimensions.width} × {dimensions.height} px
                </span>
              )}
            </div>
            <div
              className={`gp-image-preview${zoom === "fit" ? " is-fit" : ""}`}
              tabIndex={0}
              aria-label={t("图片预览")}
            >
              <div
                style={
                  zoom !== "fit" && dimensions
                    ? { width: dimensions.width * Number(zoom) }
                    : undefined
                }
              >
                <RepositoryImage
                  file={file}
                  path={file.path}
                  context={context}
                  alt={file.name}
                  onLoad={(width, height) => setDimensions({ width, height })}
                />
              </div>
            </div>
          </>
        )
      ) : text !== null ? (
        <>
          {text === "" ? (
            <p className="gp-file-notice">{t("此文件为空。")}</p>
          ) : (
            <>
              {large && mode === "preview" && (
                <p className="gp-file-notice">
                  {t("文件内容较长，已使用纯文本显示以保持流畅。")}
                </p>
              )}
              {mode === "source" || large ? (
                plain
              ) : (
                <Suspense fallback={<Spin aria-label={t("加载中…")} />}>
                  {structured ? (
                    <StructuredPreview text={text} kind={structured} />
                  ) : markdown ? (
                    <RepositoryMarkdown
                      text={text}
                      path={file.path}
                      context={context}
                    />
                  ) : (
                    <CodePreview {...codeOptions} />
                  )}
                </Suspense>
              )}
            </>
          )}
        </>
      ) : (
        <p className="gp-file-notice">
          {t(
            file.size > 1_000_000 && !image
              ? "文本超过预览限制（1 MB），请在 GitHub 查看。"
              : mode === "source"
                ? "二进制文件没有可显示的文本源码。"
                : "此文件暂不支持预览，请在 GitHub 查看。",
          )}
        </p>
      )}
    </section>
  );
}
