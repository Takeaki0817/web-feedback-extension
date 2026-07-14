import { OWNER_REPO_PATTERN } from "./github-repository";

/**
 * 入力されたoriginを scheme+host(+port) のみに正規化する。
 *
 * フルパスURL（例: https://app.example.com/some/path?q=1）が入力されても、
 * originだけを取り出す。scheme を省略した host のみの入力（例: app.example.com）は
 * https:// を補って解釈する。http/https 以外や解釈不能な入力は null を返す。
 */
export function normalizeOriginInput(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname.length === 0) return null;

  return url.origin;
}

/**
 * 入力された文字列から owner/repository を取り出して正規化する。
 *
 * 次の形式を受け付ける:
 *  - owner/repository（既に正規形）
 *  - https://github.com/owner/repository（および /issues/... 等の後続パス付き）
 *  - git@github.com:owner/repository.git
 * 末尾の .git は取り除く。解釈できない場合は null を返す。
 */
export function normalizeRepositoryInput(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  let ownerRepo = trimmed;

  // git@github.com:owner/repo(.git) 形式
  const scpMatch = /^[^@\s]+@[^:\s]+:(.+)$/u.exec(trimmed);
  if (scpMatch?.[1]) {
    ownerRepo = scpMatch[1];
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(trimmed)) {
    // https://github.com/owner/repo/... 形式
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    ownerRepo = url.pathname;
  }

  const segments = ownerRepo.split("/").filter((segment) => segment.length > 0);
  if (segments.length < 2) return null;

  const owner = segments[0]!;
  let repo = segments[1]!;
  if (repo.endsWith(".git")) {
    repo = repo.slice(0, -".git".length);
  }

  const normalized = `${owner}/${repo}`;
  return OWNER_REPO_PATTERN.test(normalized) ? normalized : null;
}
