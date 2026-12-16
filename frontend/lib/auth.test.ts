import { describe, it, expect, afterEach, vi } from "vitest";
import {
  ACCESS_TOKEN_STORAGE_KEY,
  authHeaders,
  getAccessToken,
  registerAccessTokenProvider,
} from "./auth";
import { AuthenticationRequiredError, analyzeCode, getHistory } from "./api";

afterEach(() => {
  registerAccessTokenProvider(null);
  vi.unstubAllGlobals();
  if (typeof window !== "undefined") {
    window.localStorage.clear();
  }
});

describe("getAccessToken", () => {
  it("returns null when no provider is registered and nothing is stored", async () => {
    await expect(getAccessToken()).resolves.toBeNull();
  });

  it("uses the registered provider", async () => {
    registerAccessTokenProvider(() => "provider-token");
    await expect(getAccessToken()).resolves.toBe("provider-token");
  });

  it("returns null when the provider fails instead of sending a broken header", async () => {
    registerAccessTokenProvider(() => {
      throw new Error("provider unavailable");
    });
    await expect(getAccessToken()).resolves.toBeNull();
  });

  it("ignores a storage entry that is not a token", async () => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, "   ");
    await expect(getAccessToken()).resolves.toBeNull();
  });

  it("builds an Authorization header only when a token exists", async () => {
    await expect(authHeaders()).resolves.toEqual({});
    registerAccessTokenProvider(() => "abc.def.ghi");
    await expect(authHeaders()).resolves.toEqual({ Authorization: "Bearer abc.def.ghi" });
  });
});

describe("authenticated API requests", () => {
  it("sends the bearer access token on protected calls", async () => {
    registerAccessTokenProvider(() => "access-token-value");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await getHistory();

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).toMatchObject({ Authorization: "Bearer access-token-value" });
  });

  it("does not send an Authorization header when signed out", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await getHistory();

    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("surfaces a clear error when the backend requires authentication", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Authentication required." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(getHistory()).rejects.toBeInstanceOf(AuthenticationRequiredError);
    await expect(analyzeCode("x = 1")).rejects.toBeInstanceOf(AuthenticationRequiredError);
  });
});
