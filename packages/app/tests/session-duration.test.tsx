import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  render,
  screen,
  waitFor,
  renderHook,
  act,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TokenManager } from "../src/services/auth/TokenManager";
import { SecureStorage } from "../src/services/auth/SecureStorage";
import { useAuthStore } from "../src/stores/authStore";
import { SessionSettings } from "../src/components/SessionSettings";
import { useSessionRenewal } from "../src/hooks/useSessionRenewal";

const DAY = 86400000;
const start = Date.UTC(2026, 11, 5);
const profile = { id: 1, login: "fixture" } as never;
let now = start;
beforeEach(async () => {
  useAuthStore.getState().cancelLogin();
  await TokenManager.clearAll();
  useAuthStore.setState({
    isLoggedIn: false,
    activeAccountId: null,
    token: null,
    accounts: [],
    authorization: null,
    sessionDurationDays: 30,
    error: null,
  });
  now = start;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
});
afterEach(() => {
  useAuthStore.getState().cancelLogin();
  vi.unstubAllGlobals();
});

it("restores next day offline and persists a sliding 30-day expiry on every opening", async () => {
  await TokenManager.saveSession("fixture-token", "fixture", "oauth", profile);
  expect(TokenManager.getActiveAccount()?.sessionExpiresAt).toBe(
    start + 30 * DAY,
  );
  now += DAY;
  await useAuthStore.getState().checkAuth();
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect(TokenManager.getActiveAccount()?.sessionExpiresAt).toBe(
    now + 30 * DAY,
  );
  now += 29 * DAY;
  await useAuthStore.getState().checkAuth();
  const expiry = now + 30 * DAY;
  expect(
    JSON.parse((await SecureStorage.read())!).accounts[0].sessionExpiresAt,
  ).toBe(expiry);
  now = expiry;
  await useAuthStore.getState().checkAuth();
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  expect(TokenManager.getToken()).toBeNull();
  expect(TokenManager.getAccount("1")?.token).toBe("");
  expect(await useAuthStore.getState().switchAccount("1")).toBe(false);
  await TokenManager.setSessionDurationDays(365);
  expect(await TokenManager.loadSession(true)).toBeNull();
});

it.each([7, 30, 365, 123])(
  "persists %i days across account removal and restart",
  async (days) => {
    await TokenManager.saveSession("first-token", "fixture", "token", profile);
    await TokenManager.setSessionDurationDays(days);
    await TokenManager.saveSession("second-token", "second", "token", {
      id: 2,
      login: "second",
    } as never);
    await TokenManager.removeAccount("2");
    await useAuthStore.getState().checkAuth();
    expect(useAuthStore.getState().sessionDurationDays).toBe(days);
    expect(TokenManager.getAccount("1")?.sessionExpiresAt).toBe(
      now + days * DAY,
    );
  },
);

it.each([0, -1, 1.5, NaN, Infinity, 3651])(
  "rejects invalid duration %s without changing the vault",
  async (days) => {
    const before = await SecureStorage.read();
    await expect(TokenManager.setSessionDurationDays(days)).rejects.toThrow(
      "整数天",
    );
    expect(await SecureStorage.read()).toBe(before);
  },
);

it("migrates existing encrypted sessions without forcing reauthorization", async () => {
  await SecureStorage.write(
    JSON.stringify({
      version: 2,
      activeId: "1",
      accounts: [
        {
          id: "1",
          token: "legacy-token",
          username: "fixture",
          mode: "oauth",
          profile,
          customPins: ["pin"],
        },
      ],
    }),
  );
  await useAuthStore.getState().checkAuth();
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect(TokenManager.getCustomPins("1")).toEqual(["pin"]);
  expect(TokenManager.getActiveAccount()?.sessionExpiresAt).toBe(
    now + 30 * DAY,
  );
});

it("retains expired workspace data and restores it after explicit reauthorization", async () => {
  await TokenManager.saveSession("old", "fixture", "token", profile);
  await TokenManager.saveCustomPins("1", ["pin"]);
  now += 31 * DAY;
  await TokenManager.loadSession(true);
  expect(TokenManager.getCustomPins("1")).toEqual(["pin"]);
  await TokenManager.saveSession("new", "fixture", "token", profile);
  expect(TokenManager.getToken()).toBe("new");
  expect(TokenManager.getCustomPins("1")).toEqual(["pin"]);
});

it("saves presets and validates a custom duration in settings", async () => {
  const user = userEvent.setup();
  render(<SessionSettings />);
  const select = screen.getByRole("combobox", { name: "认证有效期" });
  await user.selectOptions(select, "7");
  await waitFor(() => expect(TokenManager.getSessionDurationDays()).toBe(7));
  await user.selectOptions(select, "365");
  await waitFor(() => expect(TokenManager.getSessionDurationDays()).toBe(365));
  await user.selectOptions(select, "custom");
  const input = screen.getByRole("spinbutton", { name: "自定义天数" });
  await user.clear(input);
  await user.type(input, "0");
  expect(
    (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await user.clear(input);
  await user.type(input, "123");
  await user.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(TokenManager.getSessionDurationDays()).toBe(123));
  await useAuthStore.getState().checkAuth();
  expect(useAuthStore.getState().sessionDurationDays).toBe(123);
});

it("coalesces foreground events, renews on return and never restores a logged-out session", async () => {
  await TokenManager.saveSession("fixture-token", "fixture", "token", profile);
  await useAuthStore.getState().checkAuth();
  const view = renderHook(() => useSessionRenewal(true));
  const check = vi.spyOn(useAuthStore.getState(), "checkAuth");
  now += DAY;
  act(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("gitpulse:app-state"));
    window.dispatchEvent(new Event("pageshow"));
  });
  await waitFor(() =>
    expect(TokenManager.getActiveAccount()?.sessionExpiresAt).toBe(
      now + 30 * DAY,
    ),
  );
  expect(check).toHaveBeenCalledTimes(1);
  await act(async () => {
    await useAuthStore.getState().logout();
  });
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(check).toHaveBeenCalledTimes(1);
  expect(TokenManager.getToken()).toBeNull();
  view.unmount();
});

it("retries a failed cold-start vault read when the app returns to foreground", async () => {
  await TokenManager.saveSession(
    "recoverable-token",
    "fixture",
    "token",
    profile,
  );
  vi.spyOn(TokenManager, "loadSession").mockRejectedValueOnce(
    new Error("system vault locked"),
  );
  await useAuthStore.getState().checkAuth();
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  expect(useAuthStore.getState().error).toBe("system vault locked");
  const view = renderHook(() => useSessionRenewal(true));
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await waitFor(() => expect(useAuthStore.getState().isLoggedIn).toBe(true));
  expect(useAuthStore.getState().token).toBe("recoverable-token");
  view.unmount();
});
