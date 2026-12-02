import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Avatar,
  Button,
  Card,
  Message,
  Select,
  Spin,
  Tag,
} from "@arco-design/web-react";
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  FileCode,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "../../i18n";
import { useGitHubResource } from "../../hooks/useGitHubResource";
import {
  commits,
  type CommitSummary,
  type CommitFile,
} from "../../services/github/CommitsService";
import {
  repositories,
  repoRoute,
} from "../../services/github/RepositoryService";
import { invalidateGitHubQueryCache } from "../../services/github/GitHubService";
import { copyText } from "../../utils/clipboard";
import {
  EmptyState,
  RequestError,
  ResourceRefreshNotice,
} from "../common/ResourceState";
import { useRepository } from "./RepositoryContext";
import "./commits.css";

function pageNumber(value: string | null) {
  return value && /^\d+$/.test(value)
    ? Math.max(1, Math.min(100000, Number(value)))
    : 1;
}
function CommitIdentity({ item }: { item: CommitSummary }) {
  const { t, i18n } = useTranslation();
  const name = item.author?.login || item.commit.author?.name || t("未知作者");
  const date = item.commit.author?.date;
  const valid = date && Number.isFinite(Date.parse(date));
  return (
    <div className="gp-commit-identity">
      <Avatar size={24}>
        {item.author?.avatar_url ? (
          <img src={item.author.avatar_url} alt="" loading="lazy" />
        ) : (
          name.slice(0, 1)
        )}
      </Avatar>
      <span>{name}</span>
      {valid && (
        <time dateTime={date}>
          {new Date(date).toLocaleString(i18n.language)}
        </time>
      )}
    </div>
  );
}
function CopyCommit({ sha }: { sha: string }) {
  const { t } = useTranslation();
  return (
    <Button
      size="small"
      icon={<Copy size={14} />}
      aria-label={`${t("复制提交 SHA")} ${sha.slice(0, 8)}`}
      onClick={() =>
        void copyText(sha).then(
          () => Message.success(t("已复制")),
          () => Message.error(t("复制失败，请手动复制")),
        )
      }
    >
      <code>{sha.slice(0, 8)}</code>
    </Button>
  );
}
function CommitPager({
  page,
  hasNext,
  onPage,
  label,
}: {
  page: number;
  hasNext: boolean;
  onPage: (page: number) => void;
  label: string;
}) {
  const { t } = useTranslation();
  return (
    <nav className="gp-commit-pager" aria-label={label}>
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t("上一页")}
      </Button>
      <span>{t("第 {{page}} 页", { page })}</span>
      <Button disabled={!hasNext} onClick={() => onPage(page + 1)}>
        {t("下一页")}
      </Button>
    </nav>
  );
}
function CommitList() {
  const c = useRepository(),
    { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const ref = params.get("ref") || c.repo.default_branch;
  const page = pageNumber(params.get("commitPage"));
  const [branchPage, setBranchPage] = useState(1),
    [options, setOptions] = useState<string[]>([]);
  const branches = useGitHubResource(
    useCallback(
      (signal) =>
        repositories.branches(c.owner, c.name, branchPage, c.token, signal),
      [c.owner, c.name, branchPage, c.token],
    ),
  );
  useEffect(() => {
    if (branches.data)
      setOptions((old) => [
        ...new Set([
          ...(branchPage === 1 ? [] : old),
          ...branches.data!.data.map((branch) => branch.name),
        ]),
      ]);
  }, [branches.data]);
  const resource = useGitHubResource(
    useCallback(
      (signal) => commits.list(c.owner, c.name, ref, page, c.token, signal),
      [c.owner, c.name, ref, page, c.token],
    ),
  );
  const update = (values: Record<string, string>) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const [key, value] of Object.entries(values))
        value ? next.set(key, value) : next.delete(key);
      next.set("tab", "commits");
      next.delete("commit");
      next.delete("filesPage");
      return next;
    });
  return (
    <section aria-label={t("提交记录")}>
      <div className="gp-work-toolbar">
        <label className="gp-work-field">
          <span>
            <GitBranch size={15} />
            {t("分支")}
          </span>
          <Select
            aria-label={t("提交记录分支")}
            showSearch
            value={ref}
            options={[...new Set([ref, ...options])]}
            loading={branches.loading}
            onChange={(value) => update({ ref: value, commitPage: "" })}
            style={{ minWidth: 180, maxWidth: "100%" }}
          />
        </label>
        {branches.data?.hasNext && (
          <Button
            disabled={branches.loading}
            onClick={() => setBranchPage(branchPage + 1)}
          >
            {t("加载更多分支")}
          </Button>
        )}
        <Button
          icon={<RefreshCw size={15} />}
          disabled={resource.loading || resource.refreshing}
          onClick={() => {
            invalidateGitHubQueryCache();
            resource.reload();
            setBranchPage(1);
            branches.reload();
          }}
        >
          {t("刷新")}
        </Button>
      </div>
      {branches.error && (
        <RequestError
          error={branches.error}
          retry={branches.reload}
          onLogin={c.onShowLogin}
        />
      )}
      <ResourceRefreshNotice resource={resource} />
      {resource.loading ? (
        <Spin aria-label={t("加载中…")} />
      ) : resource.error ? (
        <RequestError
          error={resource.error}
          retry={resource.reload}
          onLogin={c.onShowLogin}
        />
      ) : (
        <>
          {resource.data?.data.length ? (
            <ol className="gp-commit-list">
              {resource.data.data.map((item) => {
                const query = new URLSearchParams(params);
                query.set("tab", "commits");
                query.set("commit", item.sha);
                query.delete("filesPage");
                return (
                  <li key={item.sha}>
                    <GitCommitHorizontal size={20} aria-hidden="true" />
                    <div className="gp-commit-summary">
                      <Link className="gp-commit-title" to={`?${query}`}>
                        {item.commit.message.split("\n")[0] ||
                          item.sha.slice(0, 8)}
                      </Link>
                      <CommitIdentity item={item} />
                    </div>
                    <CopyCommit sha={item.sha} />
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState
              title={t("暂无提交记录")}
              description={t("此分支暂无提交记录，或当前页没有更多内容。")}
            />
          )}
          <CommitPager
            page={page}
            hasNext={Boolean(resource.data?.hasNext)}
            onPage={(value) => update({ commitPage: String(value) })}
            label={t("提交记录分页")}
          />
        </>
      )}
    </section>
  );
}
function ChangedFile({
  file,
  sha,
  parent,
}: {
  file: CommitFile;
  sha: string;
  parent?: string;
}) {
  const c = useRepository(),
    { t } = useTranslation();
  const [open, setOpen] = useState(false),
    [limit, setLimit] = useState(400);
  const sourceRef = file.status === "removed" ? parent : sha;
  const query = new URLSearchParams({
    ref: sourceRef || sha,
    path: file.filename,
  });
  if (c.accountId) query.set("account", c.accountId);
  const patch = open ? file.patch?.slice(0, 200_000) : undefined;
  const lines = useMemo(() => patch?.split("\n") || [], [patch]);
  const statuses: Record<string, string> = {
    added: "新增",
    removed: "删除",
    modified: "修改",
    renamed: "重命名",
    copied: "复制",
    changed: "变更",
    unchanged: "未变更",
  };
  return (
    <article className="gp-commit-file">
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <FileCode size={16} />
          <span className="gp-commit-filename">{file.filename}</span>
          <Tag>{t(statuses[file.status] || "变更")}</Tag>
          <span className="gp-commit-stats">
            <span>+{file.additions}</span>
            <span>−{file.deletions}</span>
          </span>
        </summary>
        {open && (
          <div className="gp-commit-file-body">
            {file.previous_filename && (
              <p className="gp-work-muted">
                {t("原文件路径")}：{file.previous_filename}
              </p>
            )}
            {patch ? (
              <>
                <pre
                  className="gp-code gp-commit-patch"
                  tabIndex={0}
                  aria-label={`${t("文件差异")} ${file.filename}`}
                >
                  <code>
                    {lines.slice(0, limit).map((line, index) => (
                      <span
                        key={index}
                        className={
                          line.startsWith("+")
                            ? "gp-diff-add"
                            : line.startsWith("-")
                              ? "gp-diff-remove"
                              : line.startsWith("@@")
                                ? "gp-commit-hunk"
                                : ""
                        }
                      >
                        {line}
                        {index < Math.min(limit, lines.length) - 1 ? "\n" : ""}
                      </span>
                    ))}
                  </code>
                </pre>
                {limit < lines.length && (
                  <Button onClick={() => setLimit(limit + 400)}>
                    {t("显示更多")} · {limit}/{lines.length}
                  </Button>
                )}
                {file.patch!.length > 200_000 && (
                  <p>{t("差异内容较长，请在 GitHub 查看完整改动。")}</p>
                )}
              </>
            ) : (
              <p className="gp-work-muted">
                {t("此文件没有可显示的差异，可能是二进制文件或内容过大。")}
              </p>
            )}
            {sourceRef && (
              <Link
                className="gp-quiet-link"
                to={`${repoRoute(c.repo.full_name)}?${query}`}
              >
                {t(
                  file.status === "removed"
                    ? "查看删除前的文件"
                    : "查看此版本文件",
                )}
                <ArrowUpRight size={14} />
              </Link>
            )}
          </div>
        )}
      </details>
    </article>
  );
}
function CommitDetail({ sha }: { sha: string }) {
  const c = useRepository(),
    { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const page = pageNumber(params.get("filesPage"));
  const resource = useGitHubResource(
    useCallback(
      (signal) => commits.get(c.owner, c.name, sha, page, c.token, signal),
      [c.owner, c.name, sha, page, c.token],
    ),
  );
  const back = new URLSearchParams(params);
  back.delete("commit");
  back.delete("filesPage");
  back.set("tab", "commits");
  const item = resource.data?.data;
  const githubUrl = `https://github.com/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.name)}/commit/${encodeURIComponent(sha)}`;
  return (
    <section aria-label={t("提交详情")}>
      <div className="gp-work-toolbar">
        <Link className="gp-quiet-link" to={`?${back}`}>
          <ArrowLeft size={16} />
          {t("返回提交记录")}
        </Link>
        <Button
          icon={<RefreshCw size={15} />}
          disabled={resource.loading || resource.refreshing}
          onClick={() => {
            invalidateGitHubQueryCache();
            resource.reload();
          }}
        >
          {t("刷新")}
        </Button>
        <a
          href={githubUrl}
          className="gp-quiet-link"
          target="_blank"
          rel="noreferrer"
        >
          {t("在 GitHub 查看")}
          <ArrowUpRight size={15} />
        </a>
      </div>
      <ResourceRefreshNotice resource={resource} />
      {resource.loading ? (
        <Spin aria-label={t("加载中…")} />
      ) : resource.error ? (
        <RequestError
          error={resource.error}
          retry={resource.reload}
          onLogin={c.onShowLogin}
        />
      ) : (
        item && (
          <>
            <Card className="gp-commit-detail">
              <h2>
                {item.commit.message.split("\n")[0] || item.sha.slice(0, 8)}
              </h2>
              {item.commit.message.includes("\n") && (
                <p className="gp-commit-message">
                  {item.commit.message
                    .slice(item.commit.message.indexOf("\n") + 1)
                    .trim()}
                </p>
              )}
              <CommitIdentity item={item} />
              <div className="gp-work-toolbar">
                <CopyCommit sha={item.sha} />
                <span className="gp-commit-full-sha">{item.sha}</span>
              </div>
              {item.parents.length > 0 && (
                <div className="gp-commit-parents">
                  <span>{t("父提交")}</span>
                  {item.parents.map((parent) => {
                    const next = new URLSearchParams(params);
                    next.set("commit", parent.sha);
                    next.delete("filesPage");
                    return (
                      <Link key={parent.sha} to={`?${next}`}>
                        <code>{parent.sha.slice(0, 8)}</code>
                      </Link>
                    );
                  })}
                </div>
              )}
              {item.stats && (
                <div className="gp-commit-stats" aria-label={t("改动统计")}>
                  <span>
                    {t("新增 {{count}} 行", { count: item.stats.additions })}
                  </span>
                  <span>
                    {t("删除 {{count}} 行", { count: item.stats.deletions })}
                  </span>
                </div>
              )}
            </Card>
            <h3>
              {t("变更文件")}{" "}
              <small>
                ·{" "}
                {t("本页 {{count}} 个文件", { count: item.files?.length || 0 })}
              </small>
            </h3>
            <p className="gp-work-muted">
              {t(
                "展开文件查看差异。GitHub 最多返回 3000 个变更文件，未提供的内容请前往 GitHub 查看。",
              )}
            </p>
            {item.files?.length ? (
              item.files.map((file) => (
                <ChangedFile
                  key={`${item.sha}/${file.filename}`}
                  file={file}
                  sha={item.sha}
                  parent={item.parents[0]?.sha}
                />
              ))
            ) : (
              <p className="gp-work-muted">
                {t("此提交没有可展示的文件改动。")}
              </p>
            )}
            <CommitPager
              page={page}
              hasNext={Boolean(resource.data?.hasNext)}
              label={t("变更文件分页")}
              onPage={(value) =>
                setParams((old) => {
                  const next = new URLSearchParams(old);
                  next.set("filesPage", String(value));
                  return next;
                })
              }
            />
          </>
        )
      )}
    </section>
  );
}
export function CommitsWorkspace() {
  const [params] = useSearchParams();
  const sha = params.get("commit");
  return sha ? <CommitDetail key={sha} sha={sha} /> : <CommitList />;
}
