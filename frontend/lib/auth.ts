/**
 * Provider-agnostic access-token boundary.
 *
 * The workbench backend requires an OIDC **access token** on protected API
 * calls. No identity provider is hardcoded here:
 *
 * 1. A deployment (or the app shell) registers a token provider, for example
 *    an Auth0/Clerk/Keycloak SPA SDK wrapper:
 *
 *        registerAccessTokenProvider(() => authClient.getAccessToken());
 *
 * 2. Without a registered provider, an access token written to
 *    `localStorage["pciw.access_token"]` by the deployment's login flow is
 *    used. This is a bearer credential, never a user id — a stored user id is
 *    not proof of identity and is ignored.
 *
 * No secret, private key or ID token belongs in frontend code.
 */

export type AccessTokenProvider = () => Promise<string | null> | string | null;

export const ACCESS_TOKEN_STORAGE_KEY = "pciw.access_token";

let provider: AccessTokenProvider | null = null;

/** Register the deployment's access-token source (SDK, refresh flow, ...). */
export function registerAccessTokenProvider(next: AccessTokenProvider | null): void {
  provider = next;
}

/** Resolve the current access token, or `null` when the user is signed out. */
export async function getAccessToken(): Promise<string | null> {
  if (provider) {
    try {
      const token = await provider();
      return token && token.trim().length > 0 ? token.trim() : null;
    } catch {
      return null;
    }
  }

  if (typeof window !== "undefined" && window.localStorage) {
    const stored = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
    return stored && stored.trim().length > 0 ? stored.trim() : null;
  }

  return null;
}

/** `Authorization` header for protected requests (empty when signed out). */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
