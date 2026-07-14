import { RETRY_RECORD_TTL_MS } from "../config";
import type { RetryOperation } from "../platform/retry-store";
import { formatRepositoryTarget, type RepositoryTarget } from "../platform/settings";
import type { ReportFormInput } from "../shared/contracts";
import { ExtensionError } from "../shared/errors";

export function normalizeReportForm(
  form: ReportFormInput,
  repository: RepositoryTarget,
): ReportFormInput {
  const configuredRepository = formatRepositoryTarget(repository);
  if (configuredRepository.toLowerCase() !== form.repository.toLowerCase()) {
    throw new ExtensionError("REPOSITORY_INVALID", "送信先リポジトリが設定と一致しません。");
  }
  return {
    ...form,
    repository: configuredRepository,
    description: form.description.trim(),
    notes: form.notes.trim(),
    title: form.title.trim(),
  };
}

export function areReportFormsEqual(left: ReportFormInput, right: ReportFormInput): boolean {
  return (
    left.kind === right.kind &&
    left.description === right.description &&
    left.notes === right.notes &&
    left.repository.toLowerCase() === right.repository.toLowerCase() &&
    left.title === right.title
  );
}

export function updateRetryOperationForm(input: {
  operation: RetryOperation;
  form: ReportFormInput;
  configuredLabel: string;
  now: number;
}): RetryOperation {
  const normalized = normalizeReportForm(input.form, input.operation.repo);
  if (input.operation.phase !== "CREATING_ISSUE") {
    if (!areReportFormsEqual(input.operation.form, normalized)) {
      throw new ExtensionError(
        "CONFIGURATION_ERROR",
        "Issue作成後の内容変更はGitHub上で行ってください。",
        { issueUrl: input.operation.issue.url },
      );
    }
    return input.operation;
  }

  return {
    ...input.operation,
    form: normalized,
    configuredLabel: input.configuredLabel,
    updatedAt: input.now,
    expiresAt: input.now + RETRY_RECORD_TTL_MS,
  };
}
