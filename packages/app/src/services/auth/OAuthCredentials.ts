import type { OAuthCredentials } from "../../types/auth";

/** Missing expiry fields mean a legacy, non-expiring OAuth grant. */
export function oauthCredentials(
  response: Record<string, unknown>,
  clientId: string,
): OAuthCredentials | undefined {
  if (
    typeof response.refresh_token !== "string" ||
    !response.refresh_token.trim() ||
    typeof response.expires_in !== "number" ||
    !Number.isFinite(response.expires_in) ||
    response.expires_in <= 0
  )
    return undefined;
  return {
    clientId,
    refreshToken: response.refresh_token,
    accessTokenExpiresAt: Date.now() + response.expires_in * 1000,
    ...(typeof response.refresh_token_expires_in === "number" &&
    Number.isFinite(response.refresh_token_expires_in) &&
    response.refresh_token_expires_in > 0
      ? {
          refreshTokenExpiresAt:
            Date.now() + response.refresh_token_expires_in * 1000,
        }
      : {}),
  };
}
