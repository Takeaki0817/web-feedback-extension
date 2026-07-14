/**
 * GitHub の owner / repository 名を検証する正規表現パターンの単一ソース。
 *
 * owner: 先頭は英数字で、続けてハイフンを含む英数字を最大38文字（合計最大39文字）。
 * repository: 英数字・ドット・アンダースコア・ハイフンを1〜100文字。
 *
 * 用途に応じて RegExp を組み立てられるよう、アンカーを含まないソース文字列として公開する。
 */
export const GITHUB_OWNER_PATTERN_SOURCE = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
export const GITHUB_REPOSITORY_PATTERN_SOURCE = "[A-Za-z0-9._-]{1,100}";

/** owner 単体を完全一致で検証する。 */
export const GITHUB_OWNER_PATTERN = new RegExp(`^${GITHUB_OWNER_PATTERN_SOURCE}$`, "u");

/** repository 単体を完全一致で検証する。 */
export const GITHUB_REPOSITORY_PATTERN = new RegExp(`^${GITHUB_REPOSITORY_PATTERN_SOURCE}$`, "u");

/**
 * owner/repository を捕捉付きで完全一致検証する。
 * match[1] が owner、match[2] が repository。
 */
export const OWNER_REPO_PATTERN = new RegExp(
  `^(${GITHUB_OWNER_PATTERN_SOURCE})\\/(${GITHUB_REPOSITORY_PATTERN_SOURCE})$`,
  "u",
);
