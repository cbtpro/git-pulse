import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Spin } from "@arco-design/web-react";
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useTranslation } from "../../i18n";
import { useGitHubResource } from "../../hooks/useGitHubResource";
import { repositoryBlob } from "../../services/github/RepositoryBrowser";
import type { RepoContent } from "../../services/github/RepositoryService";
import type { FileContext } from "./RepositoryImage";
import { RequestError } from "../common/ResourceState";
GlobalWorkerOptions.workerSrc = worker;
export default function PdfPreview({
  file,
  context,
}: {
  file: RepoContent;
  context: FileContext;
}) {
  const { t } = useTranslation();
  const { owner, name, token } = context;
  const resource = useGitHubResource(
    useCallback(
      (signal) => repositoryBlob(owner, name, file, token, signal),
      [owner, name, file, token],
    ),
  );
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1),
    [zoom, setZoom] = useState(1);
  const [error, setError] = useState<Error | null>(null),
    [busy, setBusy] = useState(true);
  const [text, setText] = useState("");
  const [width, setWidth] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(() =>
      setWidth(container.current?.clientWidth || 0),
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!resource.data) return;
    let alive = true;
    let task: ReturnType<typeof getDocument> | undefined;
    setError(null);
    setPdf(null);
    setPage(1);
    void resource.data
      .arrayBuffer()
      .then((bytes) => {
        if (!alive) return;
        const assets = `${import.meta.env.BASE_URL}pdf-assets/`;
        task = getDocument({
          data: new Uint8Array(bytes),
          cMapUrl: `${assets}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${assets}standard_fonts/`,
          wasmUrl: `${assets}wasm/`,
          disableWorkerRendering: true,
          useSystemFonts: false,
          isOffscreenCanvasSupported: false,
        });
        return task.promise;
      })
      .then(
        (doc) => {
          if (alive && doc) setPdf(doc);
        },
        () => {
          if (alive)
            setError(new Error("PDF 无法打开或需要密码，请下载后阅读。"));
        },
      );
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [resource.data]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let alive = true;
    let render:
      | ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]>
      | undefined;
    setBusy(true);
    setText("");
    void pdf
      .getPage(page)
      .then(async (value) => {
        if (!alive || !canvas.current) return;
        const original = value.getViewport({ scale: 1 });
        const available = Math.max(
          200,
          (container.current?.clientWidth || 800) - 24,
        );
        const scale = Math.min(2, available / original.width) * zoom;
        const viewport = value.getViewport({ scale });
        if (
          viewport.width > 10_000 ||
          viewport.height > 30_000 ||
          viewport.width <= 0 ||
          viewport.height <= 0
        )
          throw new Error("Page dimensions exceed preview limit");
        const pixelRatio = Math.min(
          2,
          window.devicePixelRatio || 1,
          Math.sqrt(8_000_000 / Math.max(1, viewport.width * viewport.height)),
        );
        const surface = canvas.current;
        surface.width = Math.ceil(viewport.width * pixelRatio);
        surface.height = Math.ceil(viewport.height * pixelRatio);
        surface.style.width = `${viewport.width}px`;
        surface.style.height = `${viewport.height}px`;
        render = value.render({
          canvas: surface,
          viewport,
          transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await render.promise;
        const words = await value.getTextContent();
        if (alive) {
          setText(
            words.items
              .map((item) => ("str" in item ? item.str : ""))
              .join(" "),
          );
          setBusy(false);
        }
      })
      .catch((reason) => {
        if (alive && reason?.name !== "RenderingCancelledException") {
          setError(new Error("PDF 页面渲染失败，请下载后阅读。"));
          setBusy(false);
        }
      });
    return () => {
      alive = false;
      render?.cancel();
    };
  }, [pdf, page, zoom, width]);
  if (resource.error || error)
    return (
      <RequestError
        error={resource.error || error!}
        retry={() => {
          setError(null);
          resource.reload();
        }}
      />
    );
  return (
    <div className="gp-pdf-preview">
      <div className="gp-reader-toolbar">
        <Button disabled={!pdf || page <= 1} onClick={() => setPage(page - 1)}>
          {t("上一页")}
        </Button>
        <span role="status">
          {page} / {pdf?.numPages || "—"}
        </span>
        <Button
          disabled={!pdf || page >= pdf.numPages}
          onClick={() => setPage(page + 1)}
        >
          {t("下一页")}
        </Button>
        <Button disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}>
          {t("缩小")}
        </Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button disabled={zoom >= 2} onClick={() => setZoom(zoom + 0.25)}>
          {t("放大")}
        </Button>
      </div>
      {(resource.loading || !pdf || busy) && <Spin aria-label={t("加载中…")} />}
      <div className="gp-pdf-canvas" ref={container} tabIndex={0}>
        <canvas
          ref={canvas}
          aria-label={t("PDF 第 {{page}} 页", { page })}
          role="img"
        />
      </div>
      <details>
        <summary>{t("页面文本")}</summary>
        <p className="gp-pdf-text">{text || t("此页没有可提取的文本。")}</p>
      </details>
    </div>
  );
}
