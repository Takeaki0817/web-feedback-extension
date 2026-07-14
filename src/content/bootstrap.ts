import { FeedbackController } from "./controller";

export const CONTENT_ROOT_ID = "web-feedback-extension-root";

type ContentController = Readonly<{
  begin: () => Promise<void> | void;
}>;

type ContentRuntimeMessages = Readonly<{
  addListener: (listener: (message: unknown) => void) => void;
}>;

export function mountFeedbackController(input: {
  document: Document;
  runtimeMessages: ContentRuntimeMessages;
  createController?: (host: HTMLElement) => ContentController;
}): boolean {
  if (input.document.getElementById(CONTENT_ROOT_ID)) {
    return false;
  }

  const host = input.document.createElement("div");
  host.id = CONTENT_ROOT_ID;
  host.style.position = "fixed";
  host.style.inset = "0";
  host.style.zIndex = "2147483647";
  host.style.pointerEvents = "none";
  input.document.documentElement.append(host);

  const controller = (input.createController ?? ((root) => new FeedbackController(root)))(host);
  input.runtimeMessages.addListener((message: unknown) => {
    if (
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "BEGIN_SELECTION"
    ) {
      void controller.begin();
    }
  });
  return true;
}
