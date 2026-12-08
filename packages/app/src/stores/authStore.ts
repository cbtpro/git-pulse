import {
  hasPremiumAccess,
  PremiumRequiredError,
  useBillingStore,
} from "../services/billing/LifetimePurchase";
import { clearGitHubRequestState } from "../services/github/GitHubService";
import { create } from "zustand";
import { waitForAuthorizationForeground } from "../services/auth/AuthorizationLifecycle";
import { GitHubAuthService } from "../services/auth/GitHubAuthService";
import {
  authorizeWithGitHub,
  pendingGitHubAuthorization,
  type DeviceAuthorization,
} from "../services/auth/GitHubDeviceAuth";
import {
  TokenManager,
  DEFAULT_SESSION_DAYS,
  type LoginMode,
  type AccountSummary,
  type SavedAccount,
} from "../services/auth/TokenManager";
import type { UserProfile } from "../types/auth";
export type { UserProfile } from "../types/auth";

export interface AuthState {
  authorization: DeviceAuthorization | null;
  isLoggedIn: boolean;
  isLoading: boolean;
  error: string | null;
  token: string | null;
  username: string | null;
  userProfile: UserProfile | null;
  loginMode: LoginMode | null;
  accounts: AccountSummary[];
  sessionDurationDays: number;
  sessionRestoreFailed: boolean;
  setSessionDurationDays: (days: number) => Promise<boolean>;
  activeAccountId: string | null;
  loginWithToken: (token: string) => Promise<boolean>;
  loginWithGitHub: (
    onCode?: (code: DeviceAuthorization) => void,
  ) => Promise<boolean>;
  switchAccount: (id: string) => Promise<boolean>;
  removeAccount: (id: string) => Promise<void>;
  cancelLogin: () => void;
  fetchUserProfile: () => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
  checkAuth: () => Promise<void>;
  updateUserProfile: (profile: UserProfile) => void;
}
const signedOut = {
  isLoggedIn: false,
  token: null,
  username: null,
  userProfile: null,
  loginMode: null,
  activeAccountId: null,
};
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : "GitHub 登录失败，请检查网络后重试";

// Auth state stays in memory. TokenManager persists all accounts in an encrypted vault.
export const useAuthStore = create<AuthState>()((set, get) => {
  let pending: AbortController | null = null;
  let refresh: AbortController | null = null;
  let operation = 0;
  // A cached, encrypted identity is sufficient to render the workspace. A slow
  // /user request must never hold the startup screen open.
  const refreshSession = async (account: SavedAccount, current: number) => {
    const controller = new AbortController();
    refresh = controller;
    const isCurrent = () =>
      !controller.signal.aborted &&
      current === operation &&
      get().activeAccountId === account.id &&
      (get().token === account.token ||
        get().token === TokenManager.getAccount(account.id)?.token);
    try {
      const result = await GitHubAuthService.loginWithToken(
        account.token,
        controller.signal,
      );
      if (!isCurrent()) return;
      if (result.success) {
        await TokenManager.updateProfile(account.id, result.profile);
        if (isCurrent()) {
          const token =
            TokenManager.getAccount(account.id)?.token || result.token;
          if (get().token !== token) clearGitHubRequestState();
          set({
            token,
            username: result.profile.login,
            userProfile: result.profile,
            accounts: TokenManager.getAccounts(),
          });
        }
      } else if (result.invalidCredentials && get().token === account.token) {
        // Only an explicit rejection invalidates the saved session. Offline,
        // timeout and rate-limit responses leave the cached workspace usable.
        clearGitHubRequestState();
        set({ ...signedOut, error: result.error });
        await TokenManager.invalidateAccount(account.id);
        if (current === operation)
          set({
            accounts: TokenManager.getAccounts(),
            sessionDurationDays: TokenManager.getSessionDurationDays(),
          });
      }
    } catch {
      // Background refresh is best effort; never replace a newer login or show
      // a login error simply because the network/storage is temporarily slow.
    } finally {
      if (refresh === controller) refresh = null;
    }
  };
  const authenticate = async (
    getToken: (signal: AbortSignal) => Promise<string>,
    mode: LoginMode,
    restoring = false,
    accountId?: string,
  ): Promise<boolean> => {
    pending?.abort();
    refresh?.abort();
    ++operation;
    const controller = new AbortController();
    pending = controller;
    set({ isLoading: true, error: null });
    try {
      await TokenManager.loadSession();
      let generation = TokenManager.getGeneration();
      controller.signal.throwIfAborted();
      const token = await getToken(controller.signal);
      if (
        mode === "oauth" &&
        TokenManager.getPendingAuthorization()?.accessToken === token
      )
        generation = TokenManager.getGeneration();
      controller.signal.throwIfAborted();
      if (mode === "oauth")
        await waitForAuthorizationForeground(controller.signal);
      const result = await GitHubAuthService.loginWithToken(
        token,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      if (!result.success) {
        if (result.invalidCredentials && accountId) {
          await TokenManager.invalidateAccount(accountId);
          controller.signal.throwIfAborted();
          set({
            accounts: TokenManager.getAccounts(),
            sessionDurationDays: TokenManager.getSessionDurationDays(),
          });
        }
        if (restoring) {
          const cached = accountId ? TokenManager.getAccount(accountId) : null;
          if (
            !result.invalidCredentials &&
            cached?.profile?.login &&
            typeof cached.profile.id === "number"
          ) {
            set({
              isLoggedIn: true,
              token: cached.token,
              username: cached.username,
              userProfile: cached.profile,
              loginMode: cached.mode,
              activeAccountId: cached.id,
              accounts: TokenManager.getAccounts(),
              error: result.error,
            });
            return true;
          }
          set(signedOut);
        }
        if (result.invalidCredentials && mode === "oauth") {
          await TokenManager.clearPendingAuthorization();
          controller.signal.throwIfAborted();
        }
        set({ error: result.error });
        return false;
      }
      await TokenManager.saveSession(
        result.token,
        result.profile.login,
        mode,
        result.profile,
        controller.signal,
        generation,
        mode === "oauth"
          ? TokenManager.getPendingAuthorization()?.oauth
          : undefined,
      );
      controller.signal.throwIfAborted();
      if (get().token !== result.token) clearGitHubRequestState();
      set({
        isLoggedIn: true,
        token: result.token,
        username: result.profile.login,
        userProfile: result.profile,
        loginMode: mode,
        accounts: TokenManager.getAccounts(),
        sessionDurationDays: TokenManager.getSessionDurationDays(),
        activeAccountId: TokenManager.getActiveAccount()!.id,
        error: null,
      });
      return true;
    } catch (error) {
      if (error instanceof PremiumRequiredError && mode === "oauth") {
        // A paid-feature rejection is final for this attempt. Do not leave an
        // exchanged OAuth token for foreground recovery to retry forever.
        await TokenManager.clearPendingAuthorization().catch(() => undefined);
      }
      if (!controller.signal.aborted) {
        if (restoring) set(signedOut);
        set({ error: errorMessage(error) });
      }
      return false;
    } finally {
      if (pending === controller) {
        pending = null;
        const saved = mode === "oauth" ? pendingGitHubAuthorization() : null;
        set({
          isLoading: false,
          authorization: saved
            ? {
                userCode: saved.userCode,
                verificationUri: "https://github.com/login/device",
                expiresAt: saved.expiresAt,
              }
            : null,
        });
      }
    }
  };
  useBillingStore.subscribe((next, previous) => {
    if (next.entitled !== previous.entitled || next.ready !== previous.ready) {
      clearGitHubRequestState();
      set({ accounts: TokenManager.getAccounts() });
    }
  });
  TokenManager.observeExternalChanges(() => {
    const current = get();
    const saved = current.activeAccountId
      ? TokenManager.getAccount(current.activeAccountId)
      : null;
    if (
      (current.activeAccountId &&
        (!saved || TokenManager.isSessionExpired(saved))) ||
      (pending &&
        !TokenManager.getPendingAuthorization() &&
        current.authorization)
    ) {
      ++operation;
      pending?.abort();
      refresh?.abort();
      pending = null;
      clearGitHubRequestState();
      set({ ...signedOut, authorization: null, isLoading: false });
    }
    if (
      saved?.token &&
      !TokenManager.isSessionExpired(saved) &&
      saved.token !== current.token
    ) {
      clearGitHubRequestState();
      set({ token: saved.token });
    }
    set({
      accounts: TokenManager.getAccounts(),
      sessionDurationDays: TokenManager.getSessionDurationDays(),
    });
  });
  return {
    ...signedOut,
    authorization: null,
    accounts: [],
    sessionDurationDays: DEFAULT_SESSION_DAYS,
    sessionRestoreFailed: false,
    setSessionDurationDays: async (days) => {
      try {
        await TokenManager.setSessionDurationDays(days);
        set({
          sessionDurationDays: TokenManager.getSessionDurationDays(),
          accounts: TokenManager.getAccounts(),
          error: null,
        });
        return true;
      } catch (error) {
        set({ error: errorMessage(error) });
        return false;
      }
    },
    isLoading: false,
    error: null,
    loginWithToken: (token) => {
      get().cancelLogin();
      return authenticate(async () => token, "token");
    },
    loginWithGitHub: (onCode) => {
      if (pending) return Promise.resolve(false);
      return authenticate(
        (signal) =>
          authorizeWithGitHub((code) => {
            if (signal.aborted) return;
            set({ authorization: code });
            onCode?.(code);
          }, signal),
        "oauth",
      );
    },
    switchAccount: async (id) => {
      if (
        !hasPremiumAccess("accounts") &&
        get().activeAccountId !== id &&
        get().activeAccountId !== null
      ) {
        set({ error: "多个账号需要终身版，请先解锁或移除其他账号。" });
        return false;
      }
      const account = TokenManager.getAccount(id);
      if (!account) return false;
      if (TokenManager.isSessionExpired(account)) {
        set({ error: "本地认证已过期，请使用同一账号重新登录" });
        return false;
      }
      if (get().activeAccountId === id && get().isLoggedIn) return true;
      get().cancelLogin();
      return authenticate(async () => account.token, account.mode, false, id);
    },
    cancelLogin: () => {
      ++operation;
      pending?.abort();
      refresh?.abort();
      pending = null;
      set({
        isLoading: false,
        authorization: null,
        sessionRestoreFailed: false,
      });
      const current = operation;
      void TokenManager.clearPendingAuthorization().catch((error) => {
        if (
          current === operation &&
          !(error instanceof DOMException && error.name === "AbortError")
        )
          set({ error: errorMessage(error) });
      });
    },
    removeAccount: async (id) => {
      get().cancelLogin();
      const current = operation;
      const previous = get();
      if (previous.activeAccountId === id) {
        clearGitHubRequestState();
        set(signedOut);
      }
      set({ isLoading: true, error: null });
      try {
        await TokenManager.removeAccount(id);
        set({
          accounts: TokenManager.getAccounts(),
          sessionDurationDays: TokenManager.getSessionDurationDays(),
        });
      } catch (error) {
        if (current === operation)
          set({
            isLoggedIn: previous.isLoggedIn,
            token: previous.token,
            username: previous.username,
            userProfile: previous.userProfile,
            loginMode: previous.loginMode,
            activeAccountId: previous.activeAccountId,
            error: errorMessage(error),
          });
      } finally {
        if (current === operation) set({ isLoading: false });
      }
    },
    logout: async () => {
      const active = get().activeAccountId;
      if (active) await get().removeAccount(active);
      else {
        get().cancelLogin();
        set({ ...signedOut, error: null });
      }
    },
    fetchUserProfile: async () => {
      const { token, activeAccountId } = get();
      if (!token || !activeAccountId) return;
      const result = await GitHubAuthService.loginWithToken(token);
      if (result.success && get().token === token)
        get().updateUserProfile(result.profile);
    },
    updateUserProfile: (profile) => {
      const id = get().activeAccountId;
      if (!id) return;
      set({ userProfile: profile });
      void TokenManager.updateProfile(id, profile)
        .then(() => set({ accounts: TokenManager.getAccounts() }))
        .catch((error) => set({ error: errorMessage(error) }));
    },
    clearError: () => set({ error: null }),
    checkAuth: async () => {
      pending?.abort();
      refresh?.abort();
      pending = null;
      set({ authorization: null, sessionRestoreFailed: false });
      const current = ++operation;
      try {
        const account = await TokenManager.loadSession(true);
        if (current !== operation) return;
        set({
          accounts: TokenManager.getAccounts(),
          sessionDurationDays: TokenManager.getSessionDurationDays(),
        });
        if (pendingGitHubAuthorization()) {
          if (account?.profile)
            set({
              isLoggedIn: true,
              token: account.token,
              username: account.username,
              userProfile: account.profile,
              loginMode: account.mode,
              activeAccountId: account.id,
            });
          // Do not block application startup on the user's browser approval.
          void get().loginWithGitHub();
          return;
        }
        await TokenManager.clearPendingAuthorization();
        if (current !== operation) return;
        if (!account) {
          clearGitHubRequestState();
          set({ ...signedOut, error: null });
          return;
        }
        if (account.profile?.login && typeof account.profile.id === "number") {
          set({
            isLoggedIn: true,
            isLoading: false,
            token: account.token,
            username: account.username,
            userProfile: account.profile,
            loginMode: account.mode,
            activeAccountId: account.id,
            error: null,
          });
          void refreshSession(account, current);
          return;
        }
        // Legacy sessions without a validated profile still need verification.
        await authenticate(
          async () => account.token,
          account.mode,
          true,
          account.id,
        );
      } catch (error) {
        // A locked/unavailable system vault is not a GitHub rejection. Keep an
        // existing in-memory session, and retry restoration on foreground return.
        if (current === operation)
          set({ error: errorMessage(error), sessionRestoreFailed: true });
      }
    },
  };
});
