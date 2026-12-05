import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const platform = vi.hoisted(() => ({ native: true }));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => platform.native,
  invoke: vi.fn(),
}));
vi.mock("../src/services/auth/TokenManager", () => ({
  TokenManager: { clearAll: vi.fn() },
}));
vi.mock("../src/stores/authStore", () => ({
  useAuthStore: {
    getState: () => ({ cancelLogin: cancelGitHub, checkAuth: checkGitHub }),
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const cancelGitHub = vi.fn();
const checkGitHub = vi.fn();
import { invoke } from "@tauri-apps/api/core";
import {
  useAppleAccount,
  supportsAppleSignIn,
} from "../src/services/apple/AppleSignIn";
import {
  AppleAccountCard,
  AppleSignInButton,
} from "../src/components/AppleAccountCard";
import { TokenManager } from "../src/services/auth/TokenManager";
const profile = {
  user: "native-apple-id",
  name: "Mahe tester",
  email: "private@privaterelay.appleid.com",
};
const response = (action: string, value = profile) => ({
  supported: true,
  profile: value,
  outcome: action,
});
beforeEach(() => {
  platform.native = true;
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4)",
  );
  vi.mocked(invoke).mockReset();
  vi.mocked(TokenManager.clearAll).mockReset();
  checkGitHub.mockReset();
  cancelGitHub.mockReset();
  localStorage.clear();
  useAppleAccount.setState({
    ready: false,
    busy: false,
    profile: null,
    error: null,
    deleted: false,
  });
});
it("uses the native Apple profile, never localStorage identities or a GitHub token", async () => {
  localStorage.setItem("apple-profile", JSON.stringify(profile));
  expect(useAppleAccount.getState().profile).toBeNull();
  vi.mocked(invoke).mockResolvedValue(response("signedIn"));
  expect(await useAppleAccount.getState().login()).toBe(true);
  expect(invoke).toHaveBeenCalledWith("apple_sign_in", { action: "login" });
  expect(useAppleAccount.getState().profile).toEqual(profile);
  expect(checkGitHub).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(1);
});
it("keeps all other platforms on their existing login flows", async () => {
  platform.native = false;
  expect(supportsAppleSignIn()).toBe(false);
  render(<AppleSignInButton />);
  expect(screen.queryByRole("button", { name: "使用 Apple 登录" })).toBeNull();
  expect(await useAppleAccount.getState().login()).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});
it("restores native sessions and clears them only for a confirmed revocation", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(response("none"));
  await useAppleAccount.getState().refresh();
  expect(useAppleAccount.getState().profile).toEqual(profile);
  vi.mocked(invoke).mockRejectedValueOnce(new Error("network unavailable"));
  await useAppleAccount.getState().refresh();
  expect(useAppleAccount.getState().profile).toEqual(profile);
  vi.mocked(invoke).mockResolvedValueOnce({
    supported: true,
    profile: null,
    outcome: "revoked",
  });
  await useAppleAccount.getState().refresh();
  expect(useAppleAccount.getState().profile).toBeNull();
});
it("cancellation leaves no error and cannot apply a late successful login", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const login = useAppleAccount.getState().login();
  vi.mocked(invoke).mockResolvedValueOnce({
    supported: true,
    profile: null,
    outcome: "cancelled",
  });
  await useAppleAccount.getState().cancel();
  finish(response("signedIn"));
  expect(await login).toBe(false);
  expect(useAppleAccount.getState().profile).toBeNull();
  expect(useAppleAccount.getState().error).toBeNull();
  expect(useAppleAccount.getState().busy).toBe(false);
});
it("rejects malformed profiles and duplicate interactive requests", async () => {
  vi.mocked(invoke).mockResolvedValueOnce({
    supported: true,
    outcome: "signedIn",
    profile: {},
  });
  expect(await useAppleAccount.getState().login()).toBe(false);
  expect(useAppleAccount.getState().profile).toBeNull();
  vi.mocked(invoke).mockResolvedValueOnce(response("signedIn"));
  const first = useAppleAccount.getState().login();
  expect(await useAppleAccount.getState().login()).toBe(false);
  await first;
  expect(invoke).toHaveBeenCalledTimes(2);
});
it("does not let a stale restore replace a newly authenticated identity", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = useAppleAccount.getState().refresh();
  vi.mocked(invoke).mockResolvedValueOnce(response("signedIn"));
  await useAppleAccount.getState().login();
  finish({ supported: true, profile: null, outcome: "revoked" });
  await refresh;
  expect(useAppleAccount.getState().profile).toEqual(profile);
});
it("requires explicit confirmation before deleting the full device-local account", async () => {
  useAppleAccount.setState({ profile, ready: true });
  vi.mocked(invoke).mockResolvedValue({
    supported: true,
    profile: null,
    outcome: "deleted",
  });
  const user = userEvent.setup();
  render(<AppleAccountCard />);
  await user.click(screen.getByRole("button", { name: "删除本机账号" }));
  expect(TokenManager.clearAll).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "确认删除本机账号" }));
  expect(TokenManager.clearAll).toHaveBeenCalledOnce();
  expect(cancelGitHub).toHaveBeenCalledOnce();
  expect(checkGitHub).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("apple_sign_in", { action: "delete" });
  expect(useAppleAccount.getState().profile).toBeNull();
});
it("does not report successful deletion if encrypted workspace clearing fails", async () => {
  useAppleAccount.setState({ profile, ready: true });
  vi.mocked(TokenManager.clearAll).mockRejectedValueOnce(
    new Error("storage unavailable"),
  );
  expect(await useAppleAccount.getState().deleteAccount()).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
  expect(useAppleAccount.getState().profile).toEqual(profile);
  expect(useAppleAccount.getState().deleted).toBe(false);
});
it("sign-out only clears Apple identity and does not modify GitHub connections", async () => {
  useAppleAccount.setState({ profile, ready: true });
  vi.mocked(invoke).mockResolvedValue({
    supported: true,
    profile: null,
    outcome: "signedOut",
  });
  await useAppleAccount.getState().logout();
  expect(useAppleAccount.getState().profile).toBeNull();
  expect(TokenManager.clearAll).not.toHaveBeenCalled();
  expect(cancelGitHub).not.toHaveBeenCalled();
});

it("closing a login surface cannot cancel an ongoing account deletion", async () => {
  useAppleAccount.setState({ profile, ready: true });
  let finish!: () => void;
  vi.mocked(TokenManager.clearAll).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  vi.mocked(invoke).mockResolvedValue({
    supported: true,
    profile: null,
    outcome: "deleted",
  });
  const deletion = useAppleAccount.getState().deleteAccount();
  await useAppleAccount.getState().cancel();
  expect(invoke).not.toHaveBeenCalled();
  finish();
  expect(await deletion).toBe(true);
  expect(useAppleAccount.getState().deleted).toBe(true);
});
