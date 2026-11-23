import { Children, isValidElement, lazy, Suspense, useState } from "react";
import { Button, Message } from "@arco-design/web-react";
import { Copy } from "lucide-react";
import { useTranslation } from "../../i18n";
import { copyText } from "../../utils/clipboard";
const CodePreview = lazy(() => import("./CodePreview"));
function codeText(children: React.ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<{ children?: React.ReactNode }>(child)
        ? codeText(child.props.children)
        : String(child),
    )
    .join("");
}
export function MarkdownCodeBlock({
  children,
}: {
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const child = Children.toArray(children)[0];
  const props = isValidElement<{
    className?: string;
    children?: React.ReactNode;
  }>(child)
    ? child.props
    : null;
  const text = codeText(children);
  const language = props?.className?.match(/language-([\w+-]+)/)?.[1] || "text";
  const alias: Record<string, string> = {
    javascript: "js",
    typescript: "ts",
    python: "py",
    shell: "sh",
    bash: "sh",
    rust: "rs",
    markdown: "md",
  };
  const plain = (
    <pre className="gp-code">
      <code>{text}</code>
    </pre>
  );
  return (
    <div className="gp-markdown-code">
      <div className="gp-reader-toolbar">
        <span>{language}</span>
        <Button
          size="small"
          icon={<Copy size={14} />}
          onClick={() => {
            void copyText(text).then(
              () => Message.success(t("已复制")),
              () => Message.error(t("复制失败，请手动复制")),
            );
          }}
        >
          {t("复制代码块")}
        </Button>
      </div>
      {text.length > 100_000 ? (
        plain
      ) : (
        <Suspense fallback={plain}>
          <CodePreview
            text={text}
            name={`snippet.${alias[language] || language}`}
          />
        </Suspense>
      )}
    </div>
  );
}
export function MarkdownRemoteImage({
  src,
  alt,
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <span className="gp-file-image-error" role="status">
        {alt} · {t("图片暂时无法加载")}
        <Button size="small" onClick={() => setFailed(false)}>
          {t("重试")}
        </Button>
      </span>
    );
  return (
    <img
      {...props}
      src={src}
      alt={alt || ""}
      onError={() => setFailed(true)}
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  );
}
