import type { ExtensionRequest } from "../shared/contracts";
import { ExtensionError, toFailure } from "../shared/errors";
import { isExtensionRequest } from "../shared/validation";

type RequestOf<Type extends ExtensionRequest["type"]> = Extract<
  ExtensionRequest,
  { type: Type }
>;

export type ExtensionRequestHandlers = {
  [Type in ExtensionRequest["type"]]: (
    request: RequestOf<Type>,
    sender: chrome.runtime.MessageSender,
  ) => Promise<unknown>;
};

export type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
) => boolean;

export function isTrustedSender(
  sender: chrome.runtime.MessageSender,
  runtimeId: string,
): boolean {
  return sender.id === runtimeId;
}

export function isExtensionPageSender(
  sender: chrome.runtime.MessageSender,
  runtimeId: string,
  extensionRootUrl: string,
): boolean {
  return (
    isTrustedSender(sender, runtimeId) &&
    typeof sender.url === "string" &&
    sender.url.startsWith(extensionRootUrl)
  );
}

export function requireSourceMetadata(
  sender: chrome.runtime.MessageSender,
  expectedOrigin: string,
): { tabId: number; windowId: number; documentId?: string; frameId: number } {
  const tab = sender.tab;
  if (tab?.id === undefined || tab.windowId === undefined || sender.frameId !== 0 || !sender.url) {
    throw new ExtensionError("CAPTURE_FAILED", "報告元タブを確認できませんでした。");
  }

  try {
    if (new URL(sender.url).origin !== expectedOrigin) {
      throw new Error("origin mismatch");
    }
  } catch {
    throw new ExtensionError("CAPTURE_FAILED", "報告元ページが変更されました。");
  }

  return {
    tabId: tab.id,
    windowId: tab.windowId,
    ...(sender.documentId ? { documentId: sender.documentId } : {}),
    frameId: sender.frameId,
  };
}

export function dispatchExtensionRequest(
  request: ExtensionRequest,
  sender: chrome.runtime.MessageSender,
  handlers: ExtensionRequestHandlers,
): Promise<unknown> {
  switch (request.type) {
    case "CAPTURE_REQUEST":
      return handlers.CAPTURE_REQUEST(request, sender);
    case "SUBMIT_REPORT":
      return handlers.SUBMIT_REPORT(request, sender);
    case "RETRY_REPORT":
      return handlers.RETRY_REPORT(request, sender);
    case "DISCARD_REPORT":
      return handlers.DISCARD_REPORT(request, sender);
    case "GET_PAGE_SETTINGS":
      return handlers.GET_PAGE_SETTINGS(request, sender);
    case "OPEN_OPTIONS":
      return handlers.OPEN_OPTIONS(request, sender);
    case "GITHUB_AUTH_START":
      return handlers.GITHUB_AUTH_START(request, sender);
    case "GITHUB_AUTH_POLL":
      return handlers.GITHUB_AUTH_POLL(request, sender);
    case "GITHUB_AUTH_STATUS":
      return handlers.GITHUB_AUTH_STATUS(request, sender);
    case "GITHUB_LOGOUT":
      return handlers.GITHUB_LOGOUT(request, sender);
    case "VALIDATE_REPOSITORY":
      return handlers.VALIDATE_REPOSITORY(request, sender);
  }
}

export function createRuntimeMessageListener(input: {
  runtimeId: string;
  routeMessage: (
    request: ExtensionRequest,
    sender: chrome.runtime.MessageSender,
  ) => Promise<unknown>;
}): RuntimeMessageListener {
  return (message, sender, sendResponse) => {
    if (!isTrustedSender(sender, input.runtimeId) || !isExtensionRequest(message)) {
      return false;
    }

    void input.routeMessage(message, sender).then(
      (response) => sendResponse(response),
      (error: unknown) => sendResponse(toFailure(error)),
    );
    return true;
  };
}
