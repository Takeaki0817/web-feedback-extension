import { ExtensionError } from "../shared/errors";
import { GITHUB_API_TIMEOUT_MS } from "../config";

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const ACCESS_TOKEN_URL = "https://github.com/login/oauth/access_token";
const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

type DeviceCodeResponse = {
  device_code?: unknown;
  user_code?: unknown;
  verification_uri?: unknown;
  expires_in?: unknown;
  interval?: unknown;
};

type TokenResponse = {
  access_token?: unknown;
  token_type?: unknown;
  scope?: unknown;
  error?: unknown;
  error_description?: unknown;
  interval?: unknown;
};

export type DeviceAuthorization = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
};

export type DeviceTokenPoll =
  | { status: "pending"; interval: number }
  | { status: "authorized"; accessToken: string; scope: string };

async function postForm(
  url: string,
  values: Record<string, string>,
  fetchImplementation: typeof fetch,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImplementation(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(values),
      signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ExtensionError("GITHUB_API_ERROR", "GitHub認証へ接続できませんでした。", {
      retryable: true,
      cause: error,
    });
  }

  if (!response.ok) {
    throw new ExtensionError("GITHUB_API_ERROR", `GitHub認証を開始できませんでした（${response.status}）。`, {
      retryable: response.status >= 500 || response.status === 429,
    });
  }

  return response.json();
}

export async function startDeviceFlow(
  clientId: string,
  scope: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<DeviceAuthorization> {
  if (!clientId) {
    throw new ExtensionError(
      "CONFIGURATION_ERROR",
      "GitHub OAuth client IDが未設定です。ビルド設定を確認してください。",
    );
  }

  const body = (await postForm(
    DEVICE_CODE_URL,
    { client_id: clientId, scope },
    fetchImplementation,
  )) as DeviceCodeResponse;

  if (
    typeof body.device_code !== "string" ||
    typeof body.user_code !== "string" ||
    typeof body.verification_uri !== "string" ||
    typeof body.expires_in !== "number" ||
    typeof body.interval !== "number"
  ) {
    throw new ExtensionError("GITHUB_API_ERROR", "GitHub認証応答の形式が不正です。", {
      retryable: true,
    });
  }

  return {
    deviceCode: body.device_code,
    userCode: body.user_code,
    verificationUri: body.verification_uri,
    expiresIn: body.expires_in,
    interval: body.interval,
  };
}

export async function pollDeviceFlow(
  clientId: string,
  deviceCode: string,
  defaultInterval: number,
  fetchImplementation: typeof fetch = fetch,
): Promise<DeviceTokenPoll> {
  const body = (await postForm(
    ACCESS_TOKEN_URL,
    {
      client_id: clientId,
      device_code: deviceCode,
      grant_type: DEVICE_GRANT_TYPE,
    },
    fetchImplementation,
  )) as TokenResponse;

  if (typeof body.access_token === "string") {
    return {
      status: "authorized",
      accessToken: body.access_token,
      scope: typeof body.scope === "string" ? body.scope : "",
    };
  }

  if (body.error === "authorization_pending") {
    return { status: "pending", interval: defaultInterval };
  }
  if (body.error === "slow_down") {
    const interval = typeof body.interval === "number" ? body.interval : defaultInterval + 5;
    return { status: "pending", interval };
  }
  if (body.error === "access_denied") {
    throw new ExtensionError("GITHUB_NOT_AUTHENTICATED", "GitHub認証がキャンセルされました。");
  }
  if (body.error === "expired_token") {
    throw new ExtensionError(
      "GITHUB_NOT_AUTHENTICATED",
      "GitHub認証コードの有効期限が切れました。もう一度開始してください。",
    );
  }

  throw new ExtensionError("GITHUB_API_ERROR", "GitHub認証の状態を確認できませんでした。", {
    retryable: true,
    cause: typeof body.error_description === "string" ? body.error_description : body.error,
  });
}
