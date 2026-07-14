import type { ReportError, ReportErrorCode } from "./contracts";

export class ExtensionError extends Error {
  readonly code: ReportErrorCode;
  readonly retryable: boolean;
  readonly issueUrl?: string;

  constructor(
    code: ReportErrorCode,
    message: string,
    options: { retryable?: boolean; issueUrl?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ExtensionError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.issueUrl = options.issueUrl;
  }

  toReportError(): ReportError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.issueUrl ? { issueUrl: this.issueUrl } : {}),
    };
  }
}

export function toFailure(error: unknown): { ok: false; error: ReportError } {
  if (error instanceof ExtensionError) {
    return { ok: false, error: error.toReportError() };
  }

  return {
    ok: false,
    error: {
      code: "UNKNOWN_ERROR",
      message: "予期しないエラーが発生しました。入力を保持したまま再試行してください。",
      retryable: true,
    },
  };
}
