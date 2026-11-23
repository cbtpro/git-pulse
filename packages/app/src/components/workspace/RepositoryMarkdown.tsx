import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Markdown, { type Components } from "react-markdown";
import { useTranslation } from "../../i18n";
import { MarkdownCodeBlock, MarkdownRemoteImage } from "./MarkdownCodeBlock";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import { repoRoute } from "../../services/github/RepositoryService";
import { relativeRepoPath } from "../../services/github/RepositoryFiles";
import { RepositoryImage, type FileContext } from "./RepositoryImage";
import "../profile/profile-extras.css";

function InlineImage({
  context,
  path,
  alt,
}: {
  context: FileContext;
  path: string;
  alt: string;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={element} className="gp-markdown-image">
      {visible ? (
        <RepositoryImage context={context} path={path} alt={alt} />
      ) : (
        alt
      )}
    </span>
  );
}

export default function RepositoryMarkdown({
  text,
  path,
  context,
}: {
  text: string;
  path: string;
  context: FileContext;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<
    { id: string; text: string; level: number }[]
  >([]);
  useEffect(() => {
    setHeadings(
      Array.from(
        root.current?.querySelectorAll("h1[id],h2[id],h3[id],h4[id]") || [],
      ).map((heading) => ({
        id: heading.id.replace(/^user-content-/, ""),
        text: heading.textContent || "",
        level: Number(heading.tagName[1]),
      })),
    );
  }, [text]);
  const [params] = useSearchParams();
  const anchor = params.get("anchor");
  const scrollToAnchor = useCallback((hash: string) => {
    let id = hash.replace(/^#/, "");
    try {
      id = decodeURIComponent(id);
    } catch {
      return;
    }
    const target = Array.from(
      root.current?.querySelectorAll("[id]") || [],
    ).find((element) => element.id === `user-content-${id}`);
    target?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => {
    if (anchor) scrollToAnchor(anchor);
  }, [anchor, text]);
  const components = useMemo<Components>(
    () => ({
      a: ({ node: _node, href = "", children, ...props }) => {
        if (href.startsWith("#"))
          return (
            <a
              {...props}
              href={href}
              onClick={(event) => {
                event.preventDefault();
                scrollToAnchor(href);
              }}
            >
              {children}
            </a>
          );
        const relative = relativeRepoPath(href, path);
        if (relative) {
          const query = new URLSearchParams({
            ref: context.ref,
            path: relative.path,
          });
          if (context.accountId) query.set("account", context.accountId);
          if (relative.hash) query.set("anchor", relative.hash.slice(1));
          return (
            <Link
              {...props}
              to={`${repoRoute(`${context.owner}/${context.name}`)}?${query}`}
            >
              {children}
            </Link>
          );
        }
        return (
          <a {...props} href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      },
      img: ({ node: _node, src = "", alt = "", ...props }) => {
        const relative = relativeRepoPath(src, path);
        return relative ? (
          <InlineImage context={context} path={relative.path} alt={alt} />
        ) : (
          <MarkdownRemoteImage
            {...props}
            src={src || undefined}
            alt={alt}
            loading="lazy"
            referrerPolicy="no-referrer"
          />
        );
      },
      pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
      table: ({ children }) => (
        <div className="gp-table-scroll" tabIndex={0}>
          <table>{children}</table>
        </div>
      ),
    }),
    [
      path,
      context.owner,
      context.name,
      context.ref,
      context.token,
      context.accountId,
      scrollToAnchor,
    ],
  );
  return (
    <div className="gp-profile-markdown gp-repository-markdown" ref={root}>
      {headings.length > 1 && (
        <details className="gp-markdown-toc">
          <summary>{t("文档目录")}</summary>
          <nav aria-label={t("文档目录")}>
            {headings.map((heading) => (
              <button
                key={heading.id}
                style={{
                  paddingInlineStart: Math.max(0, heading.level - 1) * 12,
                }}
                onClick={() => scrollToAnchor(heading.id)}
              >
                {heading.text}
              </button>
            ))}
          </nav>
        </details>
      )}
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, rehypeSlug, rehypeSanitize]}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
