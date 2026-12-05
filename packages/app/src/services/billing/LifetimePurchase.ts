import { invoke, isTauri } from "@tauri-apps/api/core";
import { create } from "zustand";
import {
  authorizationIsForeground,
  onAuthorizationActivity,
} from "../auth/AuthorizationLifecycle";

export const LIFETIME_PRODUCT_ID = "com.chenbitao.gitpulse.pro.lifetime";

export type PremiumFeature = "widgets" | "accounts" | "offline";
export class PremiumRequiredError extends Error {
  constructor(
    public readonly feature: PremiumFeature,
    message: string,
  ) {
    super(message);
    this.name = "PremiumRequiredError";
  }
}
export interface PurchaseStatus {
  supported: boolean;
  entitled: boolean;
  available: boolean;
  productID?: string;
  displayPrice?: string;
  outcome:
    | "none"
    | "purchased"
    | "restored"
    | "notPurchased"
    | "pending"
    | "cancelled";
  error?: string;
}
export function isIOSPurchasePlatform() {
  return (
    isTauri() &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  );
}
const errors: Record<string, string> = {
  productUnavailable: "暂时无法获取终身解锁商品，请稍后重试。",
  storeUnavailable: "无法连接 App Store，请检查网络后重试。",
  paymentsDisabled: "当前设备不允许应用内购买，请检查系统限制。",
  verificationFailed: "购买验证未通过，请恢复购买或联系支持。",
  purchaseFailed: "购买未完成，请稍后重试。",
  busy: "正在处理购买，请稍候。",
};
interface BillingState extends PurchaseStatus {
  ready: boolean;
  busy: boolean;
  refreshing: boolean;
  message: string | null;
  refresh: () => Promise<void>;
  loadProduct: () => Promise<void>;
  purchase: () => Promise<void>;
  restore: () => Promise<void>;
}
// Ownership is never persisted as a user-editable flag. StoreKit supplies it on
// every launch, foreground return and after purchase/restore/transaction updates.
export const useBillingStore = create<BillingState>((set, get) => {
  let operation = 0;
  const run = async (action: "status" | "catalog" | "purchase" | "restore") => {
    if (!isIOSPurchasePlatform()) return;
    const purchaseAction = action === "purchase" || action === "restore";
    if (get().busy || (!purchaseAction && get().refreshing)) return;
    const current = ++operation;
    set({
      ...(purchaseAction
        ? { busy: true, refreshing: false }
        : { refreshing: true }),
      message: null,
    });
    try {
      const response = await invoke<PurchaseStatus>("lifetime_purchase", {
        action,
      });
      if (current !== operation) return;
      if (
        response.supported !== true ||
        response.productID !== LIFETIME_PRODUCT_ID ||
        typeof response.entitled !== "boolean" ||
        typeof response.available !== "boolean"
      )
        throw new Error("Invalid purchase status");
      const message = response.error
        ? errors[response.error] || errors.purchaseFailed
        : response.outcome === "pending"
          ? "购买正在等待批准，批准后会自动解锁。"
          : response.outcome === "notPurchased"
            ? "此 Apple 账号暂未找到有效的终身购买。"
            : null;
      set({ ...response, ready: true, message });
    } catch {
      if (current === operation)
        set({ ready: true, message: errors.storeUnavailable });
    } finally {
      if (current === operation) set({ busy: false, refreshing: false });
    }
  };
  return {
    supported: isIOSPurchasePlatform(),
    entitled: false,
    available: false,
    outcome: "none",
    ready: !isIOSPurchasePlatform(),
    busy: false,
    refreshing: false,
    message: null,
    refresh: () => run("status"),
    loadProduct: () => run("catalog"),
    purchase: () => run("purchase"),
    restore: () => run("restore"),
  };
});
export function hasPremiumAccess(_feature: PremiumFeature) {
  return !isIOSPurchasePlatform() || useBillingStore.getState().entitled;
}
export function usePremiumAccess(feature: PremiumFeature) {
  useBillingStore((state) => state.entitled);
  return hasPremiumAccess(feature);
}
export function startLifetimePurchaseSync() {
  if (!isIOSPurchasePlatform()) return () => {};
  const refresh = () => {
    if (authorizationIsForeground()) void useBillingStore.getState().refresh();
  };
  refresh();
  const unsubscribe = onAuthorizationActivity(refresh);
  // Native Transaction.updates updates verified ownership; a bounded foreground
  // poll reflects pending approvals/refunds without requesting Apple sign-in.
  const timer = setInterval(refresh, 30000);
  return () => {
    unsubscribe();
    clearInterval(timer);
  };
}
