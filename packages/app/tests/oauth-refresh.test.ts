import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { TokenManager } from "../src/services/auth/TokenManager";
import { GitHubAuthService } from "../src/services/auth/GitHubAuthService";
import { requestGitHubOAuth } from "../src/services/auth/GitHubOAuthTransport";
import { SecureStorage } from "../src/services/auth/SecureStorage";

vi.mock("../src/services/auth/GitHubOAuthTransport", () => ({
  requestGitHubOAuth: vi.fn(),
}));
const request = vi.mocked(requestGitHubOAuth);
const profile = { id: 7, login: "fixture", name: "Fixture", avatar_url: "" };
const pair = {
  clientId: "public-id",
  refreshToken: "refresh-old",
  accessTokenExpiresAt: Date.now() - 86400000,
  refreshTokenExpiresAt: Date.now() + 86400000,
};
const renewed = {
  access_token: "access-new",
  refresh_token: "refresh-new",
  expires_in: 28800,
  refresh_token_expires_in: 15897600,
};
beforeEach(async () => {
  await TokenManager.clearAll();
  await TokenManager.saveSession(
    "access-old",
    "fixture",
    "oauth",
    profile,
    undefined,
    TokenManager.getGeneration(),
    pair,
  );
  request.mockReset();
});
afterEach(() => vi.unstubAllGlobals());
it("refreshes next-day OAuth access before /user, and persists the rotated pair across reload", async () => {
  request.mockResolvedValue(renewed);
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(profile)));
  vi.stubGlobal("fetch", fetchMock);
  const result = await GitHubAuthService.loginWithToken("access-old");
  expect(result).toMatchObject({ success: true, token: "access-new" });
  expect(request).toHaveBeenCalledWith(
    "oauth/access_token",
    {
      client_id: "public-id",
      grant_type: "refresh_token",
      refresh_token: "refresh-old",
    },
    expect.any(AbortSignal),
  );
  expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
    "Bearer access-new",
  );
  await TokenManager.loadSession(true);
  expect(TokenManager.getToken()).toBe("access-new");
  expect(TokenManager.getActiveAccount()?.oauth?.refreshToken).toBe(
    "refresh-new",
  );
  expect(JSON.stringify(TokenManager.getAccounts())).not.toContain(
    "refresh-new",
  );
});
it("uses a one-time refresh token only once for concurrent callers", async () => {
  request.mockResolvedValue(renewed);
  const signal = new AbortController().signal;
  expect(
    await Promise.all([
      TokenManager.refreshOAuthToken("access-old", signal),
      TokenManager.refreshOAuthToken("access-old", signal),
    ]),
  ).toEqual(["access-new", "access-new"]);
  expect(request).toHaveBeenCalledTimes(1);
});
it("preserves the saved pair when refresh is temporarily offline", async () => {
  request.mockRejectedValue(new Error("offline"));
  await expect(
    TokenManager.refreshOAuthToken("access-old", new AbortController().signal),
  ).rejects.toThrow("offline");
  expect(TokenManager.getActiveAccount()?.oauth?.refreshToken).toBe(
    "refresh-old",
  );
  expect(TokenManager.getToken()).toBe("access-old");
});
it("does not refresh a valid access token until GitHub explicitly rejects it", async () => {
  await TokenManager.saveSession(
    "access-old",
    "fixture",
    "oauth",
    profile,
    undefined,
    TokenManager.getGeneration(),
    { ...pair, accessTokenExpiresAt: Date.now() + 86400000 },
  );
  request.mockResolvedValue(renewed);
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response("{}", { status: 401 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(profile)));
  vi.stubGlobal("fetch", fetchMock);
  expect(await GitHubAuthService.loginWithToken("access-old")).toMatchObject({
    success: true,
    token: "access-new",
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
it("keeps expired local sessions expired instead of silently extending them with refresh", async () => {
  await TokenManager.invalidateAccount("7");
  expect(
    await TokenManager.refreshOAuthToken(
      "access-old",
      new AbortController().signal,
    ),
  ).toBe("access-old");
  expect(request).not.toHaveBeenCalled();
});
it("does not resurrect credentials after logout during token rotation", async () => {
  let finish!: (value: typeof renewed) => void;
  request.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refreshing = TokenManager.refreshOAuthToken(
    "access-old",
    new AbortController().signal,
  );
  const rejected = expect(refreshing).rejects.toMatchObject({
    name: "AbortError",
  });
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  const clearing = TokenManager.clearAll();
  finish(renewed);
  await rejected;
  await clearing;
  expect(await SecureStorage.read()).not.toContain("access-new");
  expect(TokenManager.getAccounts()).toEqual([]);
});
it("retains account workspace when an unrecoverable token needs reauthorization", async () => {
  await TokenManager.saveRecentSearches("7", ["repo:fixture/project"]);
  await TokenManager.invalidateAccount("7");
  await TokenManager.loadSession();
  expect(TokenManager.getToken()).toBeNull();
  expect(TokenManager.getAccount("7")?.token).toBe("");
  expect(TokenManager.getRecentSearches("7")).toEqual(["repo:fixture/project"]);
  await TokenManager.saveSession(
    "access-reauthorized",
    "fixture",
    "oauth",
    profile,
  );
  expect(TokenManager.getToken()).toBe("access-reauthorized");
  expect(TokenManager.getActiveAccount()?.oauth).toBeUndefined();
  expect(TokenManager.getRecentSearches("7")).toEqual(["repo:fixture/project"]);
});
