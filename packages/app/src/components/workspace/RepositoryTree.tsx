import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Spin } from "@arco-design/web-react";
import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  ListTree,
  Search,
} from "lucide-react";
import { useTranslation } from "../../i18n";
import { useGitHubResource } from "../../hooks/useGitHubResource";
import {
  repositoryBrowser,
  type TreeEntry,
} from "../../services/github/RepositoryBrowser";
import { RequestError, ResourceRefreshNotice } from "../common/ResourceState";
import { PageDrawer } from "../routing/PageDrawer";
import { usePageActive } from "../routing/PageState";
import type { FileContext } from "./RepositoryImage";

export function RepositoryTree({
  context,
  path,
  onOpen,
}: {
  context: FileContext;
  path: string;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const active = usePageActive();
  const controller = useRef(new AbortController());
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current.abort();
  }, []);
  const { owner, name, ref, token } = context;
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState<Record<string, TreeEntry[]>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const tree = useGitHubResource(
    useCallback(
      async (signal) => {
        const result = await repositoryBrowser.tree(
          owner,
          name,
          ref,
          true,
          token,
          signal,
        );
        return result.truncated
          ? {
              ...(await repositoryBrowser.tree(
                owner,
                name,
                result.sha,
                false,
                token,
                signal,
              )),
              truncated: true,
            }
          : result;
      },
      [owner, name, ref, token],
    ),
  );
  useEffect(() => {
    setLoaded({});
    setExpanded(new Set());
    setQuery("");
    setError("");
  }, [owner, name, ref, token]);
  useEffect(() => {
    const parts = path.split("/");
    setExpanded(
      (old) =>
        new Set([
          ...old,
          ...parts
            .slice(0, -1)
            .map((_, index) => parts.slice(0, index + 1).join("/")),
        ]),
    );
  }, [path]);
  const all = useMemo(
    () => [...(tree.data?.tree || []), ...Object.values(loaded).flat()],
    [tree.data, loaded],
  );
  const [search, setSearch] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setSearch(query.trim().toLowerCase()), 180);
    return () => clearTimeout(id);
  }, [query]);
  const matches = useMemo(
    () =>
      all
        .filter(
          (entry) =>
            entry.type !== "commit" &&
            (search
              ? entry.type === "blob" &&
                entry.path.toLowerCase().includes(search)
              : entry.path
                  .split("/")
                  .slice(0, -1)
                  .every((_, i) =>
                    expanded.has(
                      entry.path
                        .split("/")
                        .slice(0, i + 1)
                        .join("/"),
                    ),
                  )),
        )
        .sort((a, b) => a.path.localeCompare(b.path)),
    [all, search, expanded],
  );
  const [limit, setLimit] = useState(200);
  useEffect(() => setLimit(200), [search, expanded]);
  const loadDirectory = useCallback(
    async (entry: TreeEntry) => {
      const signal = controller.current.signal;
      setBusy(entry.path);
      setError("");
      try {
        const result = await repositoryBrowser.tree(
          owner,
          name,
          entry.sha,
          false,
          token,
          signal,
        );
        if (signal.aborted) return;
        setLoaded((old) => ({
          ...old,
          [entry.path]: result.tree.map((child) => ({
            ...child,
            path: `${entry.path}/${child.path}`,
          })),
        }));
        if (result.truncated)
          setError(t("此目录结果不完整，请在 GitHub 查看剩余文件。"));
      } catch (reason) {
        if (!signal.aborted)
          setError(
            t(reason instanceof Error ? reason.message : "加载失败，请重试"),
          );
      } finally {
        if (!signal.aborted) setBusy("");
      }
    },
    [owner, name, token, t],
  );
  useEffect(() => {
    if (!active || !tree.data?.truncated || busy || error) return;
    const ancestor = all.find(
      (entry) =>
        entry.type === "tree" &&
        path.startsWith(`${entry.path}/`) &&
        !loaded[entry.path],
    );
    if (ancestor) void loadDirectory(ancestor);
  }, [active, tree.data, path, all, loaded, busy, error, loadDirectory]);
  useEffect(() => {
    panelRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [path, loaded, tree.data, visible]);
  const toggle = async (entry: TreeEntry) => {
    if (
      expanded.has(entry.path) &&
      (!tree.data?.truncated || loaded[entry.path])
    ) {
      setExpanded((old) => {
        const next = new Set(old);
        next.delete(entry.path);
        return next;
      });
      return;
    }
    if (tree.data?.truncated && !loaded[entry.path]) {
      await loadDirectory(entry);
    }
    setExpanded((old) => new Set([...old, entry.path]));
  };
  const panel = (
    <div className="gp-tree-panel" ref={panelRef}>
      <ResourceRefreshNotice resource={tree} />
      <Input
        aria-label={t("搜索文件")}
        placeholder={t("按文件名或路径查找")}
        prefix={<Search size={15} />}
        value={query}
        onChange={setQuery}
        allowClear
      />
      {tree.data?.truncated && (
        <p role="status">{t("大型仓库按目录加载，搜索仅覆盖已加载文件。")}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {!search &&
        matches.findIndex((entry) => entry.path === path) >= limit && (
          <button
            className="gp-tree-current"
            aria-current="page"
            onClick={() => {
              onOpen(path);
              setVisible(false);
            }}
            title={path}
          >
            <File size={15} />
            {path}
          </button>
        )}
      {tree.loading ? (
        <Spin />
      ) : tree.error ? (
        <RequestError error={tree.error} retry={tree.reload} />
      ) : (
        <>
          <ul aria-label={t("仓库目录")} className="gp-tree-list">
            {matches.slice(0, limit).map((entry) => (
              <li key={entry.path}>
                <button
                  style={{
                    paddingInlineStart: search
                      ? 8
                      : 8 + Math.min(12, entry.path.split("/").length - 1) * 14,
                  }}
                  aria-current={entry.path === path ? "page" : undefined}
                  aria-expanded={
                    entry.type === "tree" ? expanded.has(entry.path) : undefined
                  }
                  disabled={Boolean(busy) && entry.type === "tree"}
                  onClick={() =>
                    entry.type === "tree"
                      ? void toggle(entry)
                      : (onOpen(entry.path), setVisible(false))
                  }
                  title={entry.path}
                >
                  {entry.type === "tree" ? (
                    <>
                      {expanded.has(entry.path) ? (
                        <ChevronDown size={12} />
                      ) : (
                        <ChevronRight size={12} />
                      )}
                      <Folder size={15} />
                    </>
                  ) : (
                    <File size={15} />
                  )}
                  <span>
                    {search ? entry.path : entry.path.split("/").at(-1)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!matches.length && <p>{t("没有匹配的文件")}</p>}
          {matches.length > limit && (
            <Button long onClick={() => setLimit(limit + 200)}>
              {t("显示更多文件")}
            </Button>
          )}
        </>
      )}
    </div>
  );
  return (
    <>
      <aside className="gp-tree-desktop" aria-label={t("文件导航")}>
        <h3>{t("文件导航")}</h3>
        {panel}
      </aside>
      <Button
        className="gp-tree-trigger"
        icon={<ListTree size={16} />}
        onClick={() => setVisible(true)}
      >
        {t("目录与找文件")}
      </Button>
      <PageDrawer
        title={t("目录与找文件")}
        visible={visible}
        width="min(90vw, 380px)"
        footer={null}
        onCancel={() => setVisible(false)}
        unmountOnExit
      >
        {visible && panel}
      </PageDrawer>
    </>
  );
}
