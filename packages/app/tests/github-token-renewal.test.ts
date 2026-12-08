import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TokenManager } from "../src/services/auth/TokenManager";
import { requestGitHubOAuth } from "../src/services/auth/GitHubOAuthTransport";
import {
  clearGitHubRequestState,
  requestGitHub,
} from "../src/services/github/GitHubService";
import { useAuthStore } from "../src/stores/authStore";
import { SecureStorage } from "../src/services/auth/SecureStorage";

vi.mock("../src/services/auth/GitHubOAuthTransport", () => ({
  requestGitHubOAuth: vi.fn(),
}));
const oauth = vi.mocked(requestGitHubOAuth);
const fetchMock = vi.fn<typeof fetch>();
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
const signal = () => new AbortController().signal;
const get = (path: string, token = "access-old") =>
  requestGitHub(path, token, signal());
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
  useAuthStore.setState({
    isLoggedIn: true,
    activeAccountId: "7",
    token: "access-old",
    username: "fixture",
    userProfile: profile,
    loginMode: "oauth",
    accounts: TokenManager.getAccounts(),
  });
  oauth.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  clearGitHubRequestState();
});
afterEach(() => vi.unstubAllGlobals());

it("refreshes once before concurrent inbox, search, overview and profile requests without an auth-screen check", async () => {
  oauth.mockResolvedValue(renewed);
  fetchMock.mockImplementation(async () => new Response("{}"));
  await Promise.all(
    [
      "/notifications?all=false",
      "/search/repositories?q=tauri",
      "/users?since=0",
      "/user/orgs",
    ].map((path) => get(path)),
  );
  expect(oauth).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(useAuthStore.getState()).toMatchObject({
    isLoggedIn: true,
    token: "access-new",
    activeAccountId: "7",
  });

  for (const [, init] of fetchMock.mock.calls)
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer access-new",
    );
});
it("rotates only once for concurrent unexpected 401s and retries with the same new credential", async () => {
  await TokenManager.saveSession(
    "access-old",
    "fixture",
    "oauth",
    profile,
    undefined,
    TokenManager.getGeneration(),
    { ...pair, accessTokenExpiresAt: Date.now() + 86400000 },
  );
  oauth.mockResolvedValue(renewed);
  fetchMock.mockImplementation(
    async (_url, init) =>
      new Response("{}", {
        status:
          new Headers(init?.headers).get("Authorization") ===
          "Bearer access-old"
            ? 401
            : 200,
      }),
  );
  await Promise.all([
    get("/notifications"),
    get("/search/repositories?q=tauri"),
    get("/user/repos"),
  ]);
  expect(oauth).toHaveBeenCalledTimes(1);
  expect(
    fetchMock.mock.calls.filter(
      ([, init]) =>
        new Headers(init?.headers).get("Authorization") === "Bearer access-new",
    ),
  ).toHaveLength(3);
});
it("never retries a successful write, but safely renews a write rejected with 401", async () => {
  await TokenManager.saveSession(
    "access-old",
    "fixture",
    "oauth",
    profile,
    undefined,
    TokenManager.getGeneration(),
    { ...pair, accessTokenExpiresAt: Date.now() + 86400000 },
  );
  oauth.mockResolvedValue(renewed);
  fetchMock
    .mockResolvedValue(new Response(null, { status: 205 }))
    .mockResolvedValueOnce(new Response("{}", { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 205 }));
  await requestGitHub("/notifications/threads/1", "access-old", signal(), {
    method: "PATCH",
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await requestGitHub("/notifications/threads/2", "access-new", signal(), {
    method: "PATCH",
  });
  expect(oauth).toHaveBeenCalledTimes(1);
});
it("stops after one authentication retry when GitHub still rejects the new token", async () => {
  oauth.mockResolvedValueOnce(renewed).mockResolvedValue({
    ...renewed,
    access_token: "access-retry",
    refresh_token: "refresh-retry",
  });
  fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));
  await expect(get("/notifications")).rejects.toMatchObject({ status: 401 });
  expect(oauth).toHaveBeenCalledTimes(2); // Proactive expiry rotation, then one forced 401 recovery.
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
it("preserves credentials and workspace when renewal is offline without issuing a stale API request", async () => {
  await TokenManager.saveRecentSearches("7", ["repo:fixture/project"]);
  oauth.mockRejectedValue(new Error("offline"));
  await expect(get("/notifications")).rejects.toThrow("offline");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(TokenManager.getToken()).toBe("access-old");
  expect(TokenManager.getRecentSearches("7")).toEqual(["repo:fixture/project"]);
});
it("reuses the newest credential across multiple rotations and informs local account consumers", async () => {
  const notify = vi.fn();
  const unsubscribe = TokenManager.observeExternalChanges(notify);
  oauth.mockResolvedValueOnce(renewed).mockResolvedValueOnce({
    ...renewed,
    access_token: "access-newest",
    refresh_token: "refresh-newest",
  });
  await TokenManager.refreshOAuthToken("access-old", signal());
  await TokenManager.refreshOAuthToken("access-new", signal(), true);
  fetchMock.mockImplementation(async () => new Response("{}"));
  await get("/notifications");
  expect(
    new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization"),
  ).toBe("Bearer access-newest");
  expect(notify).toHaveBeenCalledTimes(2);
  unsubscribe();
});
it("does not decrypt the vault for every API read while the current credential is valid", async () => {
  oauth.mockResolvedValue(renewed);
  await TokenManager.refreshOAuthToken("access-old", signal());
  const read = vi.spyOn(SecureStorage, "read");
  fetchMock.mockImplementation(async () => new Response("{}"));
  await get("/notifications", "access-new");
  expect(read).not.toHaveBeenCalled();
});
it("does not replace an unknown rejected credential with the active account", async () => {
  fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));
  await expect(
    get("/notifications", "another-account-token"),
  ).rejects.toMatchObject({ status: 401 });
  expect(oauth).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it("applies the validated profile after startup rotation without rolling back a newer credential", async () => {
  oauth
    .mockResolvedValueOnce(renewed)
    .mockResolvedValueOnce({
      ...renewed,
      access_token: "access-latest",
      refresh_token: "refresh-latest",
    });
  let complete!: (value: Response) => void;
  fetchMock.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  await useAuthStore.getState().checkAuth();
  await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
  await TokenManager.refreshOAuthToken("access-new", signal(), true);
  complete(
    new Response(JSON.stringify({ ...profile, name: "Validated profile" })),
  );
  await vi.waitFor(() =>
    expect(useAuthStore.getState().userProfile?.name).toBe("Validated profile"),
  );
  expect(useAuthStore.getState().token).toBe("access-latest");
});

it("reports a rejected OAuth client accurately and preserves the saved account", async () => {
  oauth.mockResolvedValue({ error: "incorrect_client_credentials" });
  await expect(get("/notifications")).rejects.toThrow("GitHub 拒绝续期凭据");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(TokenManager.getAccount("7")?.token).toBe("access-old");
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});
