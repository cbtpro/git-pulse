import { lazy, Suspense, useMemo, useState } from "react";
import { Button, Message, Spin } from "@arco-design/web-react";
import { Code2, Copy, Eye, WrapText } from "lucide-react";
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

const CodePreview = lazy(() => import("./CodePreview"));
const RepositoryMarkdown = lazy(() => import("./RepositoryMarkdown"));

export function RepositoryFileViewer({
  file,
  context,
}: {
  file: RepoContent;
  context: FileContext;
}) {
  const { t } = useTranslation();
  const text = useMemo(() => decodeRepoText(file), [file]);
  const image = imageMime(file.name);
  const markdown = isMarkdown(file.name);
  const [mode, setMode] = useState("preview");
  const [wrap, setWrap] = useState(false);
  const [zoom, setZoom] = useState("fit");
  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
  }>();
  const large =
    text !== null &&
    (text.length > HIGHLIGHT_LIMIT || text.split("\n").length > 2500);
  const source = mode === "source" || (!image && (!markdown || large));
  const lines = text === "" ? 0 : text?.split("\n").length;
  const plain = (
    <pre
      className={`gp-code${wrap ? " is-wrapped" : ""}`}
      tabIndex={0}
      aria-label={file.name}
    >
      <code>{text}</code>
    </pre>
  );
  return (
    <section className="gp-file-viewer" aria-label={file.name}>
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
      {mode === "preview" && image ? (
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
                  {markdown ? (
                    <RepositoryMarkdown
                      text={text}
                      path={file.path}
                      context={context}
                    />
                  ) : (
                    <CodePreview text={text} name={file.name} wrap={wrap} />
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
