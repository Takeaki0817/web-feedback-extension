import { ExtensionError, toFailure } from "./errors";

describe("extension errors", () => {
  it("serializes only the safe report fields", () => {
    const error = new ExtensionError("GITHUB_API_ERROR", "GitHub failed", {
      retryable: true,
      issueUrl: "https://github.com/octo/repo/issues/1",
      cause: new Error("token-secret"),
    });

    expect(toFailure(error)).toEqual({
      ok: false,
      error: {
        code: "GITHUB_API_ERROR",
        message: "GitHub failed",
        retryable: true,
        issueUrl: "https://github.com/octo/repo/issues/1",
      },
    });
  });

  it("maps unknown failures without exposing their content", () => {
    expect(toFailure(new Error("token-secret"))).toEqual({
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "予期しないエラーが発生しました。入力を保持したまま再試行してください。",
        retryable: true,
      },
    });
  });
});
