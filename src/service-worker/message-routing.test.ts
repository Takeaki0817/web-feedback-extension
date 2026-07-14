import type { ExtensionRequest } from "../shared/contracts";
import { ExtensionError } from "../shared/errors";
import {
  createRuntimeMessageListener,
  dispatchExtensionRequest,
  isExtensionPageSender,
  requireSourceMetadata,
  type ExtensionRequestHandlers,
} from "./message-routing";

const RUNTIME_ID = "extension-id";
const EXTENSION_ROOT = `chrome-extension://${RUNTIME_ID}/`;

function createSender(
  overrides: Partial<chrome.runtime.MessageSender> = {},
): chrome.runtime.MessageSender {
  return {
    id: RUNTIME_ID,
    url: "https://app.example.com/settings?tab=profile",
    frameId: 0,
    documentId: "document-1",
    tab: { id: 10, windowId: 20 } as chrome.tabs.Tab,
    ...overrides,
  };
}

describe("service worker message source validation", () => {
  it("accepts only the matching top-level source document", () => {
    expect(requireSourceMetadata(createSender(), "https://app.example.com")).toEqual({
      tabId: 10,
      windowId: 20,
      documentId: "document-1",
      frameId: 0,
    });

    expect(() =>
      requireSourceMetadata(createSender({ frameId: 1 }), "https://app.example.com"),
    ).toThrow("報告元タブを確認できませんでした");
    expect(() =>
      requireSourceMetadata(createSender(), "https://other.example.com"),
    ).toThrow("報告元ページが変更されました");
    expect(() =>
      requireSourceMetadata(createSender({ tab: undefined }), "https://app.example.com"),
    ).toThrow("報告元タブを確認できませんでした");
  });

  it("recognizes extension pages only for the same runtime", () => {
    expect(
      isExtensionPageSender(
        createSender({ url: `${EXTENSION_ROOT}options.html` }),
        RUNTIME_ID,
        EXTENSION_ROOT,
      ),
    ).toBe(true);
    expect(
      isExtensionPageSender(
        createSender({ id: "other-extension", url: `${EXTENSION_ROOT}options.html` }),
        RUNTIME_ID,
        EXTENSION_ROOT,
      ),
    ).toBe(false);
  });
});

describe("service worker runtime listener", () => {
  it("rejects untrusted or malformed messages before routing", () => {
    let routeCount = 0;
    let responseCount = 0;
    const listener = createRuntimeMessageListener({
      runtimeId: RUNTIME_ID,
      routeMessage: () => {
        routeCount += 1;
        return Promise.resolve({ ok: true });
      },
    });
    const respond = () => {
      responseCount += 1;
    };

    expect(
      listener(
        { type: "OPEN_OPTIONS" },
        createSender({ id: "other-extension" }),
        respond,
      ),
    ).toBe(false);
    expect(listener({ type: "UNKNOWN" }, createSender(), respond)).toBe(false);
    expect(routeCount).toBe(0);
    expect(responseCount).toBe(0);
  });

  it("keeps the message channel open and returns an asynchronous success", async () => {
    const listener = createRuntimeMessageListener({
      runtimeId: RUNTIME_ID,
      routeMessage: (request) => Promise.resolve({ ok: true, type: request.type }),
    });
    const response = new Promise<unknown>((resolve) => {
      expect(listener({ type: "OPEN_OPTIONS" }, createSender(), resolve)).toBe(true);
    });

    await expect(response).resolves.toEqual({ ok: true, type: "OPEN_OPTIONS" });
  });

  it("converts handler failures into safe extension responses", async () => {
    const listener = createRuntimeMessageListener({
      runtimeId: RUNTIME_ID,
      routeMessage: () =>
        Promise.reject(
          new ExtensionError("REPOSITORY_NOT_CONFIGURED", "送信先が未設定です。"),
        ),
    });
    const response = new Promise<unknown>((resolve) => {
      expect(listener({ type: "OPEN_OPTIONS" }, createSender(), resolve)).toBe(true);
    });

    await expect(response).resolves.toEqual({
      ok: false,
      error: {
        code: "REPOSITORY_NOT_CONFIGURED",
        message: "送信先が未設定です。",
        retryable: false,
      },
    });
  });
});

describe("service worker request dispatch", () => {
  it("routes each discriminated request to its matching handler", async () => {
    const calls: ExtensionRequest[] = [];
    const requestTypes: ExtensionRequest["type"][] = [
      "CAPTURE_REQUEST",
      "SUBMIT_REPORT",
      "RETRY_REPORT",
      "DISCARD_REPORT",
      "GET_PAGE_SETTINGS",
      "OPEN_OPTIONS",
      "GITHUB_AUTH_START",
      "GITHUB_AUTH_POLL",
      "GITHUB_AUTH_STATUS",
      "GITHUB_LOGOUT",
      "VALIDATE_REPOSITORY",
    ];
    const handlers = Object.fromEntries(
      requestTypes.map((type) => [
        type,
        (request: ExtensionRequest) => {
          calls.push(request);
          return Promise.resolve(request.type);
        },
      ]),
    ) as unknown as ExtensionRequestHandlers;
    const request: ExtensionRequest = {
      type: "GITHUB_AUTH_POLL",
      deviceCode: "device-code",
      interval: 5,
    };

    await expect(dispatchExtensionRequest(request, createSender(), handlers)).resolves.toBe(
      "GITHUB_AUTH_POLL",
    );
    expect(calls).toEqual([request]);
  });
});
