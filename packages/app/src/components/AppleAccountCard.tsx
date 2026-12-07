import { useState } from "react";
import { Alert, Button, Card, Modal } from "@arco-design/web-react";
import { UserRound } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useTranslation } from "../i18n";
import {
  supportsAppleSignIn,
  useAppleAccount,
} from "../services/apple/AppleSignIn";

export function AppleSignInButton({ onSuccess }: { onSuccess?: () => void }) {
  const { t } = useTranslation();
  const account = useAppleAccount();
  if (!supportsAppleSignIn()) return null;
  return (
    <Button
      className="gp-apple-sign-in"
      long
      disabled={account.busy}
      loading={account.busy}
      onClick={async () => {
        if (await account.login()) onSuccess?.();
      }}
    >
      <span className="gp-apple-logo" aria-hidden="true">
        
      </span>
      {t("使用 Apple 登录")}
    </Button>
  );
}
export function AppleAccountCard() {
  const { t } = useTranslation();
  const account = useAppleAccount();
  const [confirming, setConfirming] = useState(false);
  const [openingError, setOpeningError] = useState(false);
  if (!supportsAppleSignIn()) return null;
  return (
    <Card className="gp-settings-card">
      <div className="gp-card-title">
        <UserRound size={20} />
        <h2>{t("码禾账号")}</h2>
      </div>
      <p>{t("使用 Apple 登录码禾，再单独连接 GitHub。")}</p>
      <p className="gp-work-muted">
        {t(
          "Apple 登录身份仅保存在本机，不会自动获得 GitHub 权限，也不会同步账号数据。",
        )}
      </p>
      {account.profile ? (
        <>
          <p>
            <strong>{account.profile.name || t("Apple 用户")}</strong>
          </p>
          {account.profile.email && <p>{account.profile.email}</p>}
          <p>{t("已使用 Apple 登录")}</p>
          <div className="gp-inline-actions">
            <Button
              disabled={account.busy}
              onClick={() => void account.logout()}
            >
              {t("退出 Apple 登录")}
            </Button>
            <Button
              status="danger"
              disabled={account.busy}
              onClick={() => setConfirming(true)}
            >
              {t("删除本机账号")}
            </Button>
          </div>
          <p className="gp-work-muted">
            {t("退出 Apple 登录不会删除已连接的 GitHub 账号。")}
          </p>
        </>
      ) : (
        <AppleSignInButton />
      )}
      {account.error && (
        <Alert type="error" role="alert" content={t(account.error)} />
      )}
      {account.deleted && (
        <Alert
          type="info"
          content={t(
            "本机账号、GitHub 凭证、离线副本和草稿已删除。请在系统设置的 Apple 账号 → 使用 Apple 登录中选择码禾，停止使用 Apple 登录。App Store 购买记录仍可恢复。",
          )}
        />
      )}
      {(account.profile || account.deleted) && (
        <Button
          type="text"
          onClick={() => {
            setOpeningError(false);
            void openUrl("https://account.apple.com").catch(() =>
              setOpeningError(true),
            );
          }}
        >
          {t("管理 Apple 授权")}
        </Button>
      )}
      {openingError && (
        <Alert
          type="error"
          content={t("无法打开 Apple 账号页面，请在系统设置中管理授权。")}
        />
      )}
      <Modal
        className="gp-account-delete-modal"
        style={{ width: "min(520px, calc(100vw - 32px))" }}
        visible={confirming}
        title={t("删除本机账号")}
        okText={t("确认删除本机账号")}
        cancelText={t("取消")}
        confirmLoading={account.busy}
        okButtonProps={{ status: "danger" }}
        onCancel={() => {
          if (!account.busy) setConfirming(false);
        }}
        onOk={async () => {
          if (await account.deleteAccount()) setConfirming(false);
        }}
      >
        <p>
          {t(
            "此操作会删除本机的 Apple 身份、所有 GitHub 凭证、离线副本及草稿，无法撤销。不会删除 GitHub 网站上的账号或仓库，也不会取消 App Store 购买。",
          )}
        </p>
      </Modal>
    </Card>
  );
}
