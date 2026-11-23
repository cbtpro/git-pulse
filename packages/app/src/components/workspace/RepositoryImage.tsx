import { useCallback, useEffect, useState } from "react";
import { Button, Spin } from "@arco-design/web-react";
import { useTranslation } from "../../i18n";
import { useGitHubResource } from "../../hooks/useGitHubResource";
import {
  repositories,
  type RepoContent,
} from "../../services/github/RepositoryService";
import { repositoryImage } from "../../services/github/RepositoryFiles";

import type { FileContext } from "../../services/github/RepositoryFiles";
export type { FileContext } from "../../services/github/RepositoryFiles";

export function RepositoryImage({
  context,
  path,
  file,
  alt,
  onLoad,
}: {
  context: FileContext;
  path: string;
  file?: RepoContent;
  alt: string;
  onLoad?: (width: number, height: number) => void;
}) {
  const { t } = useTranslation();
  const { owner, name, ref, token } = context;
  const resource = useGitHubResource(
    useCallback(
      async (signal) => {
        const content =
          file ||
          (await repositories.contents(owner, name, ref, path, token, signal));
        if (Array.isArray(content) || content.type !== "file")
          throw new Error("此文件暂不支持预览，请在 GitHub 查看。");
        return repositoryImage(owner, name, ref, content, token, signal);
      },
      [owner, name, ref, path, token, file],
    ),
  );
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!resource.data) {
      setUrl("");
      return;
    }
    const value = URL.createObjectURL(resource.data);
    setUrl(value);
    return () => URL.revokeObjectURL(value);
  }, [resource.data]);
  if (resource.error || failed)
    return (
      <span className="gp-file-image-error" role="status">
        {t(
          resource.error?.message || "无法显示此图片，请重试或在 GitHub 查看。",
        )}
        <Button
          size="small"
          onClick={() => {
            setFailed(false);
            resource.reload();
          }}
        >
          {t("重试")}
        </Button>
      </span>
    );
  if (resource.loading || !url) return <Spin aria-label={t("加载中…")} />;
  return (
    <img
      src={url}
      alt={alt}
      onError={() => setFailed(true)}
      onLoad={(event) =>
        onLoad?.(
          event.currentTarget.naturalWidth,
          event.currentTarget.naturalHeight,
        )
      }
    />
  );
}
