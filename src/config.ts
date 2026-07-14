export const GITHUB_CLIENT_ID = import.meta.env.VITE_GITHUB_CLIENT_ID?.trim() ?? "";
export const GITHUB_OAUTH_SCOPE = import.meta.env.VITE_GITHUB_OAUTH_SCOPE?.trim() || "repo";

export const ATTACHMENT_TIMEOUT_MS = 15_000;
export const ATTACHMENT_TARGET_MS = 5_000;
export const GITHUB_API_TIMEOUT_MS = 20_000;
export const RETRY_RECORD_TTL_MS = 24 * 60 * 60 * 1_000;

/**
 * 周期クリーンアップが「実行中の可能性がある operation」を誤って回収しない
 * ための stale 判定しきい値。updatedAt からこの時間を超えて更新が止まって
 * いる operation だけを孤児とみなす。添付タイムアウト（ATTACHMENT_TIMEOUT_MS）
 * を十分に上回る値にして、アップロード待機中のタブを閉じないようにする。
 */
export const RETRY_STALE_AFTER_MS = ATTACHMENT_TIMEOUT_MS * 4;
