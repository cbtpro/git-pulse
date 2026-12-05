import { useEffect } from "react";
import { Alert, Button, Card, Tag } from "@arco-design/web-react";
import { Check, Crown, RefreshCw } from "lucide-react";
import { useTranslation } from "../i18n";
import {
  isIOSPurchasePlatform,
  useBillingStore,
} from "../services/billing/LifetimePurchase";

/** The same purchase surface is used at feature entry points and in settings. */
export function PremiumCard({ feature }: { feature?: string }) {
  const { t } = useTranslation();
  const billing = useBillingStore();
  useEffect(() => {
    if (isIOSPurchasePlatform() && billing.ready)
      void useBillingStore.getState().loadProduct();
  }, [billing.ready]);
  if (!isIOSPurchasePlatform()) return null;
  return (
    <Card
      id={feature ? undefined : "gp-lifetime-purchase"}
      className="gp-settings-card gp-premium-card"
    >
      <div className="gp-card-title">
        <Crown size={20} />
        <h2>{t("码禾终身版")}</h2>
        {billing.entitled && (
          <Tag color="green">
            <Check size={12} /> {t("已终身解锁")}
          </Tag>
        )}
      </div>
      <p>
        {feature
          ? t("{{feature}}属于终身版增值功能。", { feature: t(feature) })
          : t("基础功能免费，增值功能一次购买，终身使用。")}
      </p>
      <ul className="gp-premium-features">
        <li>{t("2D / 3D 桌面贡献小组件")}</li>
        <li>{t("保存和切换多个 GitHub 账号")}</li>
        <li>{t("离线阅读副本与离线工作区")}</li>
      </ul>
      <p className="gp-work-muted">
        {t("单账号、仓库浏览、搜索及普通 GitHub 操作继续免费。")}
      </p>
      {!billing.entitled && <p>{t("一次购买，无订阅，不自动续费。")}</p>}
      <div className="gp-inline-actions">
        {!billing.entitled && (
          <Button
            type="primary"
            disabled={
              !billing.ready ||
              !billing.available ||
              billing.busy ||
              billing.refreshing
            }
            loading={billing.busy}
            onClick={() => void billing.purchase()}
          >
            {billing.displayPrice
              ? t("{{price}} 终身解锁", { price: billing.displayPrice })
              : t(billing.refreshing ? "正在获取购买价格…" : "终身解锁")}
          </Button>
        )}
        <Button
          disabled={billing.busy}
          loading={billing.busy}
          onClick={() => void billing.restore()}
        >
          {t("恢复购买")}
        </Button>
        {!billing.available && (
          <Button
            icon={<RefreshCw size={14} />}
            disabled={billing.busy || billing.refreshing}
            onClick={() => void billing.loadProduct()}
          >
            {t("重新获取商品")}
          </Button>
        )}
      </div>
      {billing.message && (
        <Alert
          type={billing.outcome === "pending" ? "info" : "warning"}
          content={t(billing.message)}
        />
      )}
      {!billing.available && !billing.refreshing && (
        <p className="gp-work-muted">
          {t("商品暂不可用，暂时无法购买；已购买用户可恢复购买。")}
        </p>
      )}
      <p className="gp-work-muted">
        {t(
          "购买绑定 Apple 账号，可在使用同一 Apple 账号的 iOS 设备上恢复。退款或撤销购买后，增值功能停止使用，本地数据保留。",
        )}
      </p>
    </Card>
  );
}

export function PremiumNotice({ feature }: { feature: string }) {
  const { t } = useTranslation();
  return (
    <Alert
      type="info"
      className="gp-premium-notice"
      content={
        <span>
          {t("{{feature}}属于终身版增值功能。", { feature: t(feature) })}{" "}
          <a
            href="#/profile/settings"
            onClick={(event) => {
              const card = document.getElementById("gp-lifetime-purchase");
              if (card) {
                event.preventDefault();
                card.scrollIntoView({ block: "start", behavior: "smooth" });
              }
            }}
          >
            {t("查看终身版")}
          </a>
        </span>
      }
    />
  );
}
