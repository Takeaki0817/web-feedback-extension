import type {
  CreatingIssueRetryOperation,
  RetryOperation,
} from "../platform/retry-store";
import { normalizeReportForm, updateRetryOperationForm } from "./retry-form";

function createOperation(): CreatingIssueRetryOperation {
  return {
    operationId: "operation-1",
    phase: "CREATING_ISSUE",
    screenshots: [new Blob(["png"], { type: "image/png" })],
    source: { tabId: 10, windowId: 20, frameId: 0 },
    repo: { owner: "Octo-Org", repo: "Feedback" },
    form: {
      kind: "Bug",
      description: "Old description",
      notes: "",
      repository: "Octo-Org/Feedback",
      title: "[Bug] Old description",
    },
    submittedForm: {
      kind: "Bug",
      description: "Old description",
      notes: "",
      repository: "Octo-Org/Feedback",
      title: "[Bug] Old description",
    },
    page: {
      url: "https://app.example.com/settings",
      title: "Settings",
      origin: "https://app.example.com",
      browser: "Chrome 149",
      viewport: { width: 1280, height: 720 },
      devicePixelRatio: 2,
    },
    captureMode: "element",
    configuredLabel: "bug",
    createdAt: 1_000,
    updatedAt: 1_000,
    expiresAt: 2_000,
  };
}

describe("retry form updates", () => {
  it("normalizes casing and surrounding whitespace against the configured repository", () => {
    expect(
      normalizeReportForm(
        {
          ...createOperation().form,
          repository: "octo-org/feedback",
          description: "  Updated  ",
        },
        createOperation().repo,
      ),
    ).toMatchObject({
      repository: "Octo-Org/Feedback",
      description: "Updated",
    });
  });

  it("persists edited values while the Issue has not been created", () => {
    const updated = updateRetryOperationForm({
      operation: createOperation(),
      form: {
        kind: "UI",
        description: "  Updated description  ",
        notes: "  note  ",
        repository: "octo-org/feedback",
        title: "  [UI] Updated  ",
      },
      configuredLabel: "type: ui",
      now: 5_000,
    });

    expect(updated).toMatchObject({
      phase: "CREATING_ISSUE",
      form: {
        kind: "UI",
        description: "Updated description",
        notes: "note",
        repository: "Octo-Org/Feedback",
        title: "[UI] Updated",
      },
      configuredLabel: "type: ui",
      updatedAt: 5_000,
    });
    expect(updated.expiresAt).toBeGreaterThan(5_000);
  });

  it("rejects changed values after an Issue exists", () => {
    const operation: RetryOperation = {
      ...createOperation(),
      phase: "ATTACHING_IMAGE",
      submittedForm: undefined,
      issue: { number: 42, url: "https://github.com/Octo-Org/Feedback/issues/42" },
      attachments: [],
    };

    expect(() =>
      updateRetryOperationForm({
        operation,
        form: { ...operation.form, title: "Changed after creation" },
        configuredLabel: operation.configuredLabel,
        now: 5_000,
      }),
    ).toThrow("Issue作成後の内容変更はGitHub上で行ってください。");
  });

  it("rejects a repository that differs from the configured target", () => {
    expect(() =>
      normalizeReportForm(
        { ...createOperation().form, repository: "octo-org/other" },
        createOperation().repo,
      ),
    ).toThrow("送信先リポジトリが設定と一致しません。");
  });
});
