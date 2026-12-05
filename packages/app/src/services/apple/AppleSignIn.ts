import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isIOSNative } from "../../utils/nativePlatform";
import { useAuthStore } from "../../stores/authStore";
import { TokenManager } from "../auth/TokenManager";
import {
  authorizationIsForeground,
  onAuthorizationActivity,
} from "../auth/AuthorizationLifecycle";

export interface AppleProfile {
  user: string;
  name?: string;
  email?: string;
}
interface NativeStatus {
  supported: boolean;
  profile: AppleProfile | null;
  outcome: string;
  error?: string;
}
interface AppleState {
  ready: boolean;
  busy: boolean;
  profile: AppleProfile | null;
  error: string | null;
  deleted: boolean;
  refresh: () => Promise<void>;
  login: () => Promise<boolean>;
  cancel: () => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<boolean>;
}
export { isIOSNative as supportsAppleSignIn };
const failure = "Apple 登录未完成，请检查网络和系统 Apple 账号后重试。";
let generation = 0;
let activeAction: string | null = null;
function parse(value: NativeStatus): NativeStatus {
  if (!value || value.supported !== true || typeof value.outcome !== "string")
    throw new Error(failure);
  if (value.error) throw new Error(failure);
  if (
    value.profile !== null &&
    (!value.profile ||
      typeof value.profile.user !== "string" ||
      !value.profile.user ||
      value.profile.user.length > 256 ||
      (value.profile.name !== undefined &&
        typeof value.profile.name !== "string") ||
      (value.profile.email !== undefined &&
        typeof value.profile.email !== "string"))
  )
    throw new Error(failure);
  return value;
}
async function request(action: string) {
  return parse(await invoke<NativeStatus>("apple_sign_in", { action }));
}
// Profile state is memory-only. Authentication and persistence are exclusively native.
export const useAppleAccount = create<AppleState>((set, get) => {
  const mutate = async (action: "login" | "logout" | "delete") => {
    if (!isIOSNative() || get().busy) return false;
    const current = ++generation;
    activeAction = action;
    set({ busy: true, error: null, deleted: false });
    try {
      if (action === "delete") {
        useAuthStore.getState().cancelLogin();
        await TokenManager.clearAll();
        await useAuthStore.getState().checkAuth();
      }
      const result = await request(action);
      if (current !== generation) return false;
      set({
        profile: result.profile,
        ready: true,
        deleted: result.outcome === "deleted",
      });
      return (
        action !== "login" ||
        (result.outcome === "signedIn" && result.profile !== null)
      );
    } catch {
      if (current === generation) set({ error: failure });
      return false;
    } finally {
      if (current === generation) {
        activeAction = null;
        set({ busy: false, ready: true });
      }
    }
  };
  return {
    ready: false,
    busy: false,
    profile: null,
    error: null,
    deleted: false,
    refresh: async () => {
      if (!isIOSNative() || get().busy) return;
      const current = ++generation;
      try {
        const result = await request("status");
        if (current === generation && !get().busy)
          set({ profile: result.profile, ready: true, error: null });
      } catch {
        if (current === generation && !get().busy)
          set({ ready: true, error: failure });
      }
    },
    login: () => mutate("login"),
    logout: async () => {
      await mutate("logout");
    },
    deleteAccount: () => mutate("delete"),
    cancel: async () => {
      if (!isIOSNative() || !get().busy || activeAction !== "login") return;
      // Invalidate pending UI callbacks before cancelling the native sheet.
      const current = ++generation;
      try {
        const result = await request("cancel");
        if (current === generation)
          set({ profile: result.profile, error: null });
      } catch {
        if (current === generation) set({ error: failure });
      } finally {
        if (current === generation) {
          activeAction = null;
          set({ busy: false, ready: true });
        }
      }
    },
  };
});
export function startAppleSignInSync() {
  if (!isIOSNative()) return () => {};
  let stopped = false;
  let checking = false;
  const refresh = async () => {
    if (stopped || checking || !authorizationIsForeground()) return;
    checking = true;
    try {
      await useAppleAccount.getState().refresh();
    } finally {
      checking = false;
    }
  };
  void refresh();
  const stop = onAuthorizationActivity(() => void refresh());
  const timer = window.setInterval(() => void refresh(), 30_000);
  return () => {
    stopped = true;
    stop();
    window.clearInterval(timer);
  };
}
