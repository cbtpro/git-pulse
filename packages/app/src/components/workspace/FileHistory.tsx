import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Input, Spin } from "@arco-design/web-react";
import { diffLines } from "diff";
import { useTranslation } from "../../i18n";
import { useGitHubResource } from "../../hooks/useGitHubResource";
import { repositoryBrowser } from "../../services/github/RepositoryBrowser";
import { repoRoute } from "../../services/github/RepositoryService";
import { PageModal } from "../routing/PageModal";
import { RequestError } from "../common/ResourceState";
import type { FileContext } from "./RepositoryImage";
export default function FileHistory({
  context,
  path,
  onClose,
}: {
  context: FileContext;
  path: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { owner, name, ref, token } = context;
  const [page, setPage] = useState(1),
    [base, setBase] = useState(""),
    [head, setHead] = useState(ref);
  const [visibleLines, setVisibleLines] = useState(1000);
  const [compare, setCompare] = useState<{ base: string; head: string } | null>(
    null,
  );
  const history = useGitHubResource(
    useCallback(
      (signal) =>
        repositoryBrowser.history(owner, name, ref, path, page, token, signal),
      [owner, name, ref, path, page, token],
    ),
  );
  const comparison = useGitHubResource(
    useCallback(
      async (signal) =>
        compare
          ? Promise.all([
              repositoryBrowser.textAt(
                owner,
                name,
                compare.base,
                path,
                token,
                signal,
              ),
              repositoryBrowser.textAt(
                owner,
                name,
                compare.head,
                path,
                token,
                signal,
              ),
            ])
          : null,
      [owner, name, path, token, compare],
    ),
  );
  const diff = useMemo(() => {
    const values = comparison.data;
    if (
      !values ||
      values.some((value) => value.text === null || value.text.length > 200_000)
    )
      return null;
    return diffLines(values[0].text!, values[1].text!, {
      timeout: 80,
      maxEditLength: 2000,
    });
  }, [comparison.data]);
  const diffRows = useMemo(
    () =>
      diff?.flatMap((part) =>
        part.value
          .split(/(?<=\n)/)
          .map((line) => ({ line, added: part.added, removed: part.removed })),
      ),
    [diff],
  );
  return (
    <PageModal
      title={`${t("文件历史与对比")} · ${path}`}
      visible
      onCancel={onClose}
      footer={null}
      style={{ width: 1000, maxWidth: "94vw" }}
      className="gp-history-modal"
      unmountOnExit
    >
      <p className="gp-file-meta">
        {t("历史按当前路径查询，重命名前的记录可在 GitHub 查看。")}
      </p>
      <form
        className="gp-compare-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (base.trim() && head.trim()) {
            setVisibleLines(1000);
            setCompare({ base: base.trim(), head: head.trim() });
          }
        }}
      >
        <Input
          aria-label={t("旧版本或分支")}
          placeholder={t("旧版本或分支")}
          value={base}
          onChange={setBase}
        />
        <Input
          aria-label={t("新版本或分支")}
          placeholder={t("新版本或分支")}
          value={head}
          onChange={setHead}
        />
        <Button
          htmlType="submit"
          type="primary"
          disabled={!base.trim() || !head.trim()}
        >
          {t("比较版本")}
        </Button>
      </form>
      {compare && (
        <section aria-label={t("文件差异")}>
          {comparison.loading ? (
            <Spin />
          ) : comparison.error ? (
            <RequestError error={comparison.error} retry={comparison.reload} />
          ) : (
            <>
              {comparison.data?.some((value) => value.missing) && (
                <Alert content={t("某个版本中不存在此路径，按空文件比较。")} />
              )}
              {diffRows ? (
                <>
                  <pre className="gp-code gp-file-diff" tabIndex={0}>
                    {diffRows.slice(0, visibleLines).map((part, index) => (
                      <span
                        key={index}
                        className={
                          part.added
                            ? "gp-diff-add"
                            : part.removed
                              ? "gp-diff-remove"
                              : ""
                        }
                      >
                        {part.added ? "+ " : part.removed ? "− " : "  "}
                        {part.line}
                      </span>
                    ))}
                  </pre>
                  {diffRows.length > visibleLines && (
                    <Button
                      onClick={() => setVisibleLines(visibleLines + 1000)}
                    >
                      {t("显示更多")} · {visibleLines}/{diffRows.length}
                    </Button>
                  )}
                </>
              ) : (
                <Alert
                  content={t(
                    "文件为二进制、内容过大或差异过多，无法在应用内比较。",
                  )}
                />
              )}
            </>
          )}
        </section>
      )}
      {history.loading ? (
        <Spin />
      ) : history.error ? (
        <RequestError error={history.error} retry={history.reload} />
      ) : (
        <ul className="gp-file-history-list">
          {history.data?.data.map((item) => (
            <li key={item.sha}>
              <div>
                <Link
                  to={`${repoRoute(`${owner}/${name}`)}?${new URLSearchParams({ tab: "commits", ref, commit: item.sha, ...(context.accountId ? { account: context.accountId } : {}) })}`}
                >
                  {item.commit.message.split("\n")[0]}
                </Link>
                <p className="gp-file-meta">
                  {item.sha.slice(0, 8)} · {item.commit.author.name} ·{" "}
                  {new Date(item.commit.author.date).toLocaleString()}
                </p>
              </div>
              <Button size="small" onClick={() => setBase(item.sha)}>
                {t("设为旧版本")}
              </Button>
              <Button size="small" onClick={() => setHead(item.sha)}>
                {t("设为新版本")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!history.loading && !history.error && !history.data?.data.length && (
        <p>{t("此路径暂无提交记录。")}</p>
      )}
      <div className="gp-reader-toolbar">
        <Button
          disabled={page === 1 || history.loading}
          onClick={() => setPage(page - 1)}
        >
          {t("上一页")}
        </Button>
        <span>{page}</span>
        <Button
          disabled={!history.data?.hasNext || history.loading}
          onClick={() => setPage(page + 1)}
        >
          {t("下一页")}
        </Button>
      </div>
    </PageModal>
  );
}
