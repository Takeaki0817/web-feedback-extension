export const ISSUE_KINDS = ["Bug", "UI", "Content", "Improvement"] as const;

export type IssueKind = (typeof ISSUE_KINDS)[number];

export const ISSUE_KIND_LABELS: Record<IssueKind, string> = {
  Bug: "不具合・動かない",
  UI: "見た目・操作",
  Content: "文章・情報",
  Improvement: "改善アイデア",
};

export type CaptureMode = "element" | "freeform";

export type CaptureArea = {
  mode: CaptureMode;
  x: number;
  y: number;
  width: number;
  height: number;
  viewport: {
    width: number;
    height: number;
  };
};

export type PageContext = {
  url: string;
  title: string;
  origin: string;
  browser: string;
  viewport: {
    width: number;
    height: number;
  };
  devicePixelRatio: number;
};

export type ReportFormInput = {
  kind: IssueKind;
  description: string;
  notes: string;
  repository: string;
  title: string;
};

export const REPORT_ERROR_CODES = [
  "UNSUPPORTED_PAGE",
  "SOURCE_TAB_INACTIVE",
  "CAPTURE_FAILED",
  "SCREENSHOT_TOO_LARGE",
  "GITHUB_NOT_AUTHENTICATED",
  "REPOSITORY_NOT_CONFIGURED",
  "REPOSITORY_INVALID",
  "GITHUB_API_ERROR",
  "GITHUB_PERMISSION_DENIED",
  "GITHUB_ACCOUNT_MISMATCH",
  "GITHUB_ATTACHMENT_UI_NOT_FOUND",
  "GITHUB_ATTACHMENT_URL_NOT_FOUND",
  "GITHUB_ATTACHMENT_TIMEOUT",
  "GITHUB_ATTACHMENT_FAILED",
  "GITHUB_ATTACHMENT_INVALID_PAGE",
  "GITHUB_ATTACHMENT_INVALID_REQUEST",
  "GITHUB_TAB_CLOSED",
  "ISSUE_UPDATE_FAILED",
  "RETRY_RECORD_NOT_FOUND",
  "RETRY_RECORD_CONFLICT",
  "CONFIGURATION_ERROR",
  "UNKNOWN_ERROR",
] as const;

export type ReportErrorCode = (typeof REPORT_ERROR_CODES)[number];

export type ReportError = {
  code: ReportErrorCode;
  message: string;
  retryable: boolean;
  issueUrl?: string;
};

export type CaptureRequest = {
  type: "CAPTURE_REQUEST";
  operationId: string;
  area: CaptureArea;
  page: PageContext;
};

export type SubmitReportRequest = {
  type: "SUBMIT_REPORT";
  operationId: string;
  form: ReportFormInput;
  page: PageContext;
  area: CaptureArea;
  /** 撮影順のキャプチャ dataURL（1〜MAX_SCREENSHOTS 枚）。 */
  screenshotDataUrls: string[];
};

export type RetryReportRequest = {
  type: "RETRY_REPORT";
  operationId: string;
  form: ReportFormInput;
};

export type DiscardReportRequest = {
  type: "DISCARD_REPORT";
  operationId: string;
};

export type GetPageSettingsRequest = {
  type: "GET_PAGE_SETTINGS";
  origin: string;
};

export type OpenOptionsRequest = {
  type: "OPEN_OPTIONS";
};

export type GithubAuthStartRequest = {
  type: "GITHUB_AUTH_START";
};

export type GithubAuthPollRequest = {
  type: "GITHUB_AUTH_POLL";
  deviceCode: string;
  interval: number;
};

export type GithubAuthStatusRequest = {
  type: "GITHUB_AUTH_STATUS";
};

export type GithubLogoutRequest = {
  type: "GITHUB_LOGOUT";
};

export type ValidateRepositoryRequest = {
  type: "VALIDATE_REPOSITORY";
  repository: string;
};

export type ExtensionRequest =
  | CaptureRequest
  | SubmitReportRequest
  | RetryReportRequest
  | DiscardReportRequest
  | GetPageSettingsRequest
  | OpenOptionsRequest
  | GithubAuthStartRequest
  | GithubAuthPollRequest
  | GithubAuthStatusRequest
  | GithubLogoutRequest
  | ValidateRepositoryRequest;

export type BeginSelectionMessage = {
  type: "BEGIN_SELECTION";
};

export type GithubAttachmentUploadMessage = {
  type: "GITHUB_ATTACHMENT_UPLOAD";
  operationId: string;
  expectedLogin: string;
  dataUrl: string;
  fileName: string;
  timeoutMs: number;
};

export type CaptureSuccess = {
  ok: true;
  dataUrl: string;
};

export type ReportSuccess = {
  ok: true;
  issueUrl: string;
  warnings: string[];
};

export type DiscardReportSuccess = {
  ok: true;
};

export type FailureResponse = {
  ok: false;
  error: ReportError;
};

export type ExtensionResponse<T> = T | FailureResponse;

export type PageSettingsResponse = {
  ok: true;
  repository: string | null;
  labelMapping: Record<IssueKind, string>;
};

export type GithubAuthStartResponse = {
  ok: true;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
};

export type GithubAuthPollResponse =
  | {
      ok: true;
      status: "pending";
      interval: number;
    }
  | {
      ok: true;
      status: "authenticated";
      login: string;
    };

export type GithubAuthStatusResponse = {
  ok: true;
  authenticated: boolean;
  login?: string;
};

export type RepositoryValidationResponse = {
  ok: true;
  repository: string;
  hasIssues: boolean;
  canWrite: boolean;
  canApplyLabels: boolean;
  labels: string[];
};
