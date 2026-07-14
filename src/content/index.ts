import { mountFeedbackController } from "./bootstrap";

mountFeedbackController({
  document,
  runtimeMessages: chrome.runtime.onMessage,
});
