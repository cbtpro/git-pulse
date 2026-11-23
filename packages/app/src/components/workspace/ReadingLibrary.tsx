import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Input, Message } from "@arco-design/web-react";
import { Bookmark, Clock, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n";
import { useAccountWorkspace } from "../../hooks/useAccountWorkspace";
import {
  readingFiles,
  clearRecentFiles,
  updateReadingFile,
} from "../../services/auth/ReadingLibrary";
import { repoRoute } from "../../services/github/RepositoryService";
import { PageModal } from "../routing/PageModal";
export function ReadingLibrary({ accountId }: { accountId: string | null }) {
  const { t } = useTranslation();
  useAccountWorkspace(accountId);
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(false),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    const listener = () => setRevision((value) => value + 1);
    window.addEventListener("gitpulse:workspace", listener);
    return () => window.removeEventListener("gitpulse:workspace", listener);
  }, []);
  void revision;
  const items = Object.values(readingFiles(accountId))
    .filter(
      (item) =>
        (!favorites || item.favorite) &&
        `${item.repository}/${item.path}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => b.visitedAt - a.visitedAt);
  const run = (promise: Promise<void>) =>
    void promise.catch((error) =>
      Message.error(
        t(error instanceof Error ? error.message : "操作失败，请重试"),
      ),
    );
  return (
    <>
      <Button icon={<Clock size={15} />} onClick={() => setOpen(true)}>
        {t("最近阅读与收藏")}
      </Button>
      <PageModal
        visible={open}
        title={t("最近阅读与收藏")}
        onCancel={() => setOpen(false)}
        footer={null}
        style={{ width: 720, maxWidth: "94vw" }}
        unmountOnExit
      >
        {!accountId && <p>{t("游客阅读记录仅在本次运行中保留。")}</p>}
        <div className="gp-reader-toolbar">
          <Input
            aria-label={t("搜索阅读记录")}
            value={query}
            onChange={setQuery}
            allowClear
            placeholder={t("搜索阅读记录")}
          />
          <Button
            aria-pressed={favorites}
            onClick={() => setFavorites(!favorites)}
          >
            {t("只看收藏")}
          </Button>
          <Button onClick={() => run(clearRecentFiles(accountId))}>
            {t("清空非收藏记录")}
          </Button>
        </div>
        <ul className="gp-reading-list">
          {items.map((item) => {
            const params = new URLSearchParams({
              ref: item.ref,
              path: item.path,
            });
            if (accountId) params.set("account", accountId);
            return (
              <li key={item.key}>
                <Link
                  to={`${repoRoute(item.repository)}?${params}`}
                  onClick={() => setOpen(false)}
                >
                  <strong>{item.path}</strong>
                  <small>
                    {item.repository} · {item.ref}
                  </small>
                </Link>
                <Button
                  aria-label={`${t(item.favorite ? "取消文件收藏" : "收藏文件")} ${item.path}`}
                  icon={
                    <Bookmark
                      size={15}
                      fill={item.favorite ? "currentColor" : "none"}
                    />
                  }
                  onClick={() =>
                    run(
                      updateReadingFile(accountId, {
                        ...item,
                        favorite: !item.favorite,
                      }),
                    )
                  }
                />
                <Button
                  aria-label={`${t("删除记录")} ${item.path}`}
                  icon={<Trash2 size={15} />}
                  onClick={() => run(updateReadingFile(accountId, item, true))}
                />
              </li>
            );
          })}
        </ul>
        {!items.length && <p>{t("暂无阅读记录")}</p>}
      </PageModal>
    </>
  );
}
