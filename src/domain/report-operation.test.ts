import {
  createIdleReportOperation,
  failReportOperation,
  markReportCaptured,
  recordImageAttached,
  recordIssueCreated,
  recordIssueUpdated,
  retryReportOperation,
  startReportOperation,
  type ReportOperationError,
} from "./report-operation";

const issue = { number: 42, url: "https://github.test/acme/app/issues/42" };
const error: ReportOperationError = { code: "TEMPORARY_FAILURE", message: "retry later" };

describe("successful report operation", () => {
  it("represents idle and captured states", () => {
    expect(createIdleReportOperation()).toEqual({ status: "IDLE" });
    expect(markReportCaptured()).toEqual({ status: "CAPTURED" });
  });

  it("moves through issue creation, attachment, update, and success", () => {
    const creating = startReportOperation("op-42");
    const attaching = recordIssueCreated(creating, issue);
    const updating = recordImageAttached(attaching, "https://github.test/image.png");
    const succeeded = recordIssueUpdated(updating);

    expect(creating).toEqual({ status: "CREATING_ISSUE", operationId: "op-42" });
    expect(attaching).toEqual({ status: "ATTACHING_IMAGE", operationId: "op-42", issue });
    expect(updating).toEqual({
      status: "UPDATING_ISSUE",
      operationId: "op-42",
      issue,
      imageUrl: "https://github.test/image.png",
    });
    expect(succeeded).toEqual({ status: "SUCCEEDED", operationId: "op-42", issue });
  });
});

describe("retryable report operation", () => {
  it("retries issue creation without an Issue reference", () => {
    const failed = failReportOperation(startReportOperation("op-42"), error);

    expect(failed).toEqual({
      status: "RETRYABLE_ERROR",
      retryTarget: "CREATING_ISSUE",
      operationId: "op-42",
      error,
    });
    expect(retryReportOperation(failed)).toEqual({
      status: "CREATING_ISSUE",
      operationId: "op-42",
    });
  });

  it("retries attachment against the already-created Issue", () => {
    const attaching = recordIssueCreated(startReportOperation("op-42"), issue);
    const failed = failReportOperation(attaching, error);

    expect(failed).toEqual({
      status: "RETRYABLE_ERROR",
      retryTarget: "ATTACHING_IMAGE",
      operationId: "op-42",
      issue,
      error,
    });
    expect(retryReportOperation(failed)).toEqual(attaching);
  });

  it("retries only the body update while retaining Issue and image URL", () => {
    const updating = recordImageAttached(
      recordIssueCreated(startReportOperation("op-42"), issue),
      "https://github.test/image.png",
    );
    const failed = failReportOperation(updating, error);

    expect(failed).toEqual({
      status: "RETRYABLE_ERROR",
      retryTarget: "UPDATING_ISSUE",
      operationId: "op-42",
      issue,
      imageUrl: "https://github.test/image.png",
      error,
    });
    expect(retryReportOperation(failed)).toEqual(updating);
  });
});
