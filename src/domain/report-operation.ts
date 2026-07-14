export const RETRY_TARGETS = [
  "CREATING_ISSUE",
  "ATTACHING_IMAGE",
  "UPDATING_ISSUE",
] as const;

export type RetryTarget = (typeof RETRY_TARGETS)[number];

export type IssueReference = Readonly<{
  number: number;
  url: string;
}>;

export type ReportOperationError = Readonly<{
  code: string;
  message: string;
}>;

export type IdleReportOperation = Readonly<{
  status: "IDLE";
}>;

export type CapturedReportOperation = Readonly<{
  status: "CAPTURED";
}>;

export type CreatingIssueReportOperation = Readonly<{
  status: "CREATING_ISSUE";
  operationId: string;
}>;

export type AttachingImageReportOperation = Readonly<{
  status: "ATTACHING_IMAGE";
  operationId: string;
  issue: IssueReference;
}>;

export type UpdatingIssueReportOperation = Readonly<{
  status: "UPDATING_ISSUE";
  operationId: string;
  issue: IssueReference;
  imageUrl: string;
}>;

export type SucceededReportOperation = Readonly<{
  status: "SUCCEEDED";
  operationId: string;
  issue: IssueReference;
}>;

export type RetryCreatingIssueReportOperation = Readonly<{
  status: "RETRYABLE_ERROR";
  retryTarget: "CREATING_ISSUE";
  operationId: string;
  error: ReportOperationError;
}>;

export type RetryAttachingImageReportOperation = Readonly<{
  status: "RETRYABLE_ERROR";
  retryTarget: "ATTACHING_IMAGE";
  operationId: string;
  issue: IssueReference;
  error: ReportOperationError;
}>;

export type RetryUpdatingIssueReportOperation = Readonly<{
  status: "RETRYABLE_ERROR";
  retryTarget: "UPDATING_ISSUE";
  operationId: string;
  issue: IssueReference;
  imageUrl: string;
  error: ReportOperationError;
}>;

export type RetryableErrorReportOperation =
  | RetryCreatingIssueReportOperation
  | RetryAttachingImageReportOperation
  | RetryUpdatingIssueReportOperation;

export type ActiveReportOperation =
  | CreatingIssueReportOperation
  | AttachingImageReportOperation
  | UpdatingIssueReportOperation;

export type ReportOperationState =
  | IdleReportOperation
  | CapturedReportOperation
  | ActiveReportOperation
  | RetryableErrorReportOperation
  | SucceededReportOperation;

export function createIdleReportOperation(): IdleReportOperation {
  return { status: "IDLE" };
}

export function markReportCaptured(): CapturedReportOperation {
  return { status: "CAPTURED" };
}

export function startReportOperation(operationId: string): CreatingIssueReportOperation {
  return {
    status: "CREATING_ISSUE",
    operationId,
  };
}

export function recordIssueCreated(
  state: CreatingIssueReportOperation,
  issue: IssueReference,
): AttachingImageReportOperation {
  return {
    status: "ATTACHING_IMAGE",
    operationId: state.operationId,
    issue,
  };
}

export function recordImageAttached(
  state: AttachingImageReportOperation,
  imageUrl: string,
): UpdatingIssueReportOperation {
  return {
    status: "UPDATING_ISSUE",
    operationId: state.operationId,
    issue: state.issue,
    imageUrl,
  };
}

export function recordIssueUpdated(
  state: UpdatingIssueReportOperation,
): SucceededReportOperation {
  return {
    status: "SUCCEEDED",
    operationId: state.operationId,
    issue: state.issue,
  };
}

export function failReportOperation(
  state: ActiveReportOperation,
  error: ReportOperationError,
): RetryableErrorReportOperation {
  switch (state.status) {
    case "CREATING_ISSUE":
      return {
        status: "RETRYABLE_ERROR",
        retryTarget: "CREATING_ISSUE",
        operationId: state.operationId,
        error,
      };
    case "ATTACHING_IMAGE":
      return {
        status: "RETRYABLE_ERROR",
        retryTarget: "ATTACHING_IMAGE",
        operationId: state.operationId,
        issue: state.issue,
        error,
      };
    case "UPDATING_ISSUE":
      return {
        status: "RETRYABLE_ERROR",
        retryTarget: "UPDATING_ISSUE",
        operationId: state.operationId,
        issue: state.issue,
        imageUrl: state.imageUrl,
        error,
      };
  }
}

export function retryReportOperation(
  state: RetryableErrorReportOperation,
): ActiveReportOperation {
  switch (state.retryTarget) {
    case "CREATING_ISSUE":
      return {
        status: "CREATING_ISSUE",
        operationId: state.operationId,
      };
    case "ATTACHING_IMAGE":
      return {
        status: "ATTACHING_IMAGE",
        operationId: state.operationId,
        issue: state.issue,
      };
    case "UPDATING_ISSUE":
      return {
        status: "UPDATING_ISSUE",
        operationId: state.operationId,
        issue: state.issue,
        imageUrl: state.imageUrl,
      };
  }
}
