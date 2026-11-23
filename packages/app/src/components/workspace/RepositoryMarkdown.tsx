import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Markdown from "react-markdown";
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
  const root = useRef<HTMLDivElement>(null);
  const [params] = useSearchParams();
  const anchor = params.get("anchor");
  const scrollToAnchor = (hash: string) => {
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
  };
  useEffect(() => {
    if (anchor) scrollToAnchor(anchor);
  }, [anchor, text]);
  return (
    <div className="gp-profile-markdown gp-repository-markdown" ref={root}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, rehypeSlug, rehypeSanitize]}
        components={{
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
              <a
                {...props}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            );
          },
          img: ({ node: _node, src = "", alt = "", ...props }) => {
            const relative = relativeRepoPath(src, path);
            return relative ? (
              <InlineImage context={context} path={relative.path} alt={alt} />
            ) : (
              <img
                {...props}
                src={src || undefined}
                alt={alt}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            );
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
