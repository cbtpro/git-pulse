import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const environment = vi.hoisted(() => ({
  native: true,
  raw: null as string | null,
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => environment.native,
  invoke: vi.fn(),
}));
vi.mock("../src/services/auth/SecureStorage", () => ({
  SecureStorage: {
    read: async () => environment.raw,
    update: async (
      change: (raw: string | null) => string | null,
      replace = false,
    ) => {
      environment.raw = change(replace ? null : environment.raw);
      return environment.raw;
    },
  },
}));
import { invoke } from "@tauri-apps/api/core";
import {
  hasPremiumAccess,
  useBillingStore,
  type PurchaseStatus,
} from "../src/services/billing/LifetimePurchase";
import { PremiumCard } from "../src/components/PremiumCard";
import { TokenManager } from "../src/services/auth/TokenManager";
import {
  cacheDocument,
  saveDraft,
} from "../src/services/auth/OfflineWorkspace";
import { OfflineWorkspacePage } from "../src/pages/OfflineWorkspacePage";
import { MemoryRouter } from "react-router-dom";
import { useAuthStore } from "../src/stores/authStore";
import { github } from "../src/services/github/GitHubService";
import { startContributionWidgetSync } from "../src/services/widgets/WidgetService";
import type { WidgetSnapshot } from "../src/services/widgets/ContributionWidgetSync";
import { GitHubAuthService } from "../src/services/auth/GitHubAuthService";
import * as deviceAuth from "../src/services/auth/GitHubDeviceAuth";

const free: PurchaseStatus = {
  supported: true,
  entitled: false,
  available: true,
  displayPrice: "¥12.00",
  productID: "com.chenbitao.gitpulse.pro.lifetime",
  outcome: "none",
};
beforeEach(async () => {
  environment.native = true;
  useAuthStore.getState().cancelLogin();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7)",
  );
  await TokenManager.clearAll();
  useAuthStore.setState({
    isLoggedIn: false,
    token: null,
    username: null,
    activeAccountId: null,
  });
  localStorage.clear();
  useBillingStore.setState({
    ...free,
    ready: true,
    busy: false,
    refreshing: false,
    message: null,
  });
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(free);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("never accepts a localStorage license and only enables features after native verification", async () => {
  localStorage.setItem("gitpulse-pro", "true");
  localStorage.setItem("entitled", "true");
  for (const feature of ["widgets", "accounts", "offline"] as const)
    expect(hasPremiumAccess(feature)).toBe(false);
  vi.mocked(invoke).mockResolvedValueOnce({ ...free, entitled: true });
  await useBillingStore.getState().refresh();
  expect(hasPremiumAccess("widgets")).toBe(true);
  vi.mocked(invoke).mockResolvedValueOnce(free);
  await useBillingStore.getState().refresh();
  expect(hasPremiumAccess("widgets")).toBe(false);
});

it.each(["cancelled", "pending"] as const)(
  "does not unlock a %s purchase",
  async (outcome) => {
    vi.mocked(invoke).mockResolvedValueOnce({ ...free, outcome });
    await useBillingStore.getState().purchase();
    expect(hasPremiumAccess("accounts")).toBe(false);
    expect(useBillingStore.getState().busy).toBe(false);
    expect(useBillingStore.getState().outcome).toBe(outcome);
  },
);

it("restores verified ownership without a new purchase and preserves it on temporary network failure", async () => {
  vi.mocked(invoke).mockResolvedValueOnce({
    ...free,
    entitled: true,
    outcome: "restored",
  });
  await useBillingStore.getState().restore();
  expect(invoke).toHaveBeenLastCalledWith("lifetime_purchase", {
    action: "restore",
  });
  expect(hasPremiumAccess("offline")).toBe(true);
  vi.mocked(invoke).mockRejectedValueOnce(new Error("offline"));
  await useBillingStore.getState().refresh();
  expect(hasPremiumAccess("offline")).toBe(true);
  expect(useBillingStore.getState().message).toContain("App Store");
  vi.mocked(invoke).mockResolvedValueOnce({ ...free, outcome: "notPurchased" });
  await useBillingStore.getState().restore();
  expect(hasPremiumAccess("offline")).toBe(false);
});

it("rejects unavailable, invalid and unverified purchase results and prevents duplicate calls", async () => {
  vi.mocked(invoke).mockResolvedValueOnce({
    ...free,
    error: "verificationFailed",
  });
  await useBillingStore.getState().purchase();
  expect(hasPremiumAccess("widgets")).toBe(false);
  expect(useBillingStore.getState().message).toContain("验证未通过");
  vi.mocked(invoke).mockResolvedValueOnce({
    supported: true,
    entitled: "true",
  });
  await useBillingStore.getState().refresh();
  expect(hasPremiumAccess("widgets")).toBe(false);
  let finish!: (status: PurchaseStatus) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const purchase = useBillingStore.getState().purchase();
  const count = vi.mocked(invoke).mock.calls.length;
  await useBillingStore.getState().purchase();
  expect(invoke).toHaveBeenCalledTimes(count);
  finish({ ...free, entitled: true, outcome: "purchased" });
  await purchase;
  expect(hasPremiumAccess("widgets")).toBe(true);
});

it("lets free users log in and reauthorize one account, restricts additional accounts and preserves data on revocation", async () => {
  const profile = { id: 1, login: "first" } as never;
  await TokenManager.saveSession("first", "first", "token", profile);
  await TokenManager.saveSession("renewed", "first", "token", profile);
  await expect(
    TokenManager.saveSession("second", "second", "token", {
      id: 2,
      login: "second",
    } as never),
  ).rejects.toThrow("终身版");
  expect(TokenManager.getToken()).toBe("renewed");
  useBillingStore.setState({ entitled: true });
  await TokenManager.saveSession("second", "second", "token", {
    id: 2,
    login: "second",
  } as never);
  await TokenManager.saveCustomPins("1", ["pin"]);
  useBillingStore.setState({ entitled: false });
  expect(TokenManager.getAccount("1")?.token).toBe("");
  expect(TokenManager.getToken()).toBe("second");
  expect(TokenManager.getAccounts()).toHaveLength(2);
  expect(TokenManager.getCustomPins("1")).toEqual(["pin"]);
});

it("disables free offline caching while preserving drafts and previously purchased documents", async () => {
  await TokenManager.saveSession("first", "first", "token", {
    id: 1,
    login: "first",
  } as never);
  const doc = {
    key: "first/repo/readme/main",
    ref: "main",
    kind: "readme" as const,
    repository: "first/repo",
    title: "Readme",
    body: "private",
    url: "https://github.com/first/repo",
  };
  await cacheDocument("1", doc);
  expect(TokenManager.getWorkspace("1").documents).toEqual({});
  useBillingStore.setState({ entitled: true });
  await cacheDocument("1", doc);
  useBillingStore.setState({ entitled: false });
  await saveDraft("1", {
    key: "first/repo/issue/1",
    repository: "first/repo",
    kind: "issue",
    number: 1,
    body: "do not lose my work",
    updatedAt: 1,
  });
  expect(
    TokenManager.getWorkspace("1").documents["first/repo/readme/main"].body,
  ).toBe("private");
  expect(TokenManager.getWorkspace("1").drafts["first/repo/issue/1"].body).toBe(
    "do not lose my work",
  );
  render(
    <MemoryRouter>
      <OfflineWorkspacePage onShowLogin={vi.fn()} />
    </MemoryRouter>,
  );
  expect(screen.getByText("离线工作区属于终身版增值功能。")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "搜索离线副本" })).toBeNull();
});

it("shows StoreKit's actual localized price, purchases once and offers restore", async () => {
  const user = userEvent.setup();
  render(<PremiumCard />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "¥12.00 终身解锁" })).toBeTruthy(),
  );
  vi.mocked(invoke).mockResolvedValueOnce({
    ...free,
    entitled: true,
    outcome: "purchased",
  });
  await user.click(screen.getByRole("button", { name: "¥12.00 终身解锁" }));
  await screen.findByText("已终身解锁");
  expect(screen.queryByRole("button", { name: "¥12.00 终身解锁" })).toBeNull();
  expect(screen.getByRole("button", { name: "恢复购买" })).toBeTruthy();
});

it("keeps other platforms unchanged and hides iOS purchase controls", async () => {
  environment.native = false;
  expect(hasPremiumAccess("widgets")).toBe(true);
  expect(hasPremiumAccess("accounts")).toBe(true);
  expect(hasPremiumAccess("offline")).toBe(true);
  render(<PremiumCard />);
  expect(screen.queryByText("码禾终身版")).toBeNull();
  await act(async () => {
    await useBillingStore.getState().purchase();
  });
  expect(invoke).not.toHaveBeenCalled();
});

it("lets restore supersede a slow catalog request and ignores its obsolete response", async () => {
  let finish!: (status: PurchaseStatus) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const catalog = useBillingStore.getState().loadProduct();
  expect(useBillingStore.getState().refreshing).toBe(true);
  vi.mocked(invoke).mockResolvedValueOnce({
    ...free,
    entitled: true,
    outcome: "restored",
  });
  await useBillingStore.getState().restore();
  expect(hasPremiumAccess("widgets")).toBe(true);
  finish(free);
  await catalog;
  expect(hasPremiumAccess("widgets")).toBe(true);
  expect(useBillingStore.getState().refreshing).toBe(false);
});

it("only syncs paid widgets and clears shared account data when the entitlement is revoked", async () => {
  const snapshots: WidgetSnapshot[] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "contribution_widget_status")
      return { supported: true, available: true, canPin: false };
    if (command === "sync_contribution_widget") {
      snapshots.push((args as { snapshot: WidgetSnapshot }).snapshot);
      return;
    }
    return free;
  });
  const fetch = vi.spyOn(github, "contributions").mockResolvedValue({
    totalContributions: 1,
    weeks: [
      {
        contributionDays: [
          {
            date: "2026-12-05",
            weekday: 6,
            contributionCount: 1,
            contributionLevel: "FIRST_QUARTILE",
            color: "#9be9a8",
          },
        ],
      },
    ],
  });
  useAuthStore.setState({
    isLoggedIn: true,
    token: "fixture",
    username: "first",
    activeAccountId: "1",
  });
  const stop = startContributionWidgetSync();
  try {
    await vi.waitFor(() => expect(snapshots.at(-1)?.status).toBe("signedOut"));
    expect(fetch).not.toHaveBeenCalled();
    useBillingStore.setState({ entitled: true });
    await vi.waitFor(() => expect(snapshots.at(-1)?.status).toBe("ready"));
    expect(fetch).toHaveBeenCalledOnce();
    useBillingStore.setState({ entitled: false });
    await vi.waitFor(() =>
      expect(snapshots.at(-1)).toMatchObject({
        status: "signedOut",
        username: null,
        days: [],
      }),
    );
  } finally {
    stop();
  }
});

it("clears a premium-rejected OAuth checkpoint instead of repeatedly restoring the second-account login", async () => {
  vi.stubEnv("VITE_GITHUB_CLIENT_ID", "billing-fixture");
  await TokenManager.saveSession("first", "first", "token", {
    id: 1,
    login: "first",
  } as never);
  await TokenManager.savePendingAuthorization(
    {
      id: "second-attempt",
      clientId: "billing-fixture",
      deviceCode: "private",
      userCode: "TEST",
      expiresAt: Date.now() + 900000,
      nextPollAt: Date.now(),
      interval: 5,
      accessToken: "second",
    },
    new AbortController().signal,
  );
  vi.spyOn(deviceAuth, "authorizeWithGitHub").mockResolvedValue("second");
  vi.spyOn(GitHubAuthService, "loginWithToken").mockResolvedValue({
    success: true,
    token: "second",
    profile: { id: 2, login: "second" } as never,
  });
  expect(await useAuthStore.getState().loginWithGitHub()).toBe(false);
  expect(TokenManager.getPendingAuthorization()).toBeNull();
  expect(useAuthStore.getState().authorization).toBeNull();
  expect(useAuthStore.getState().error).toContain("终身版");
  expect(TokenManager.getToken()).toBe("first");
});
