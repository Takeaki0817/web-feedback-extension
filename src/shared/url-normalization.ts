import { OWNER_REPO_PATTERN } from "./github-repository";

/**
 * 送信先ルートの正規形を作る。
 *
 * ルートは scheme+host(+port) に、任意でパスの前置きを続けた文字列
 * （例: https://app.example.com、https://portal.example.com/docs）。
 * クエリとフラグメントは捨て、末尾のスラッシュは取り除く（ルートパスは origin のみ）。
 * http/https 以外や解釈できない URL は null を返す。
 */
function routeFromUrl(url: URL): string | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname.length === 0) return null;
  const path = url.pathname.replace(/\/+$/u, "");
  return `${url.origin}${path}`;
}

/**
 * 入力された送信先（ページのURL）を正規形のルートにする。
 *
 * パスは前置きとして残し、クエリ・フラグメント・末尾のスラッシュは除く。
 * scheme を省略した入力（例: app.example.com/docs）は https:// を補って解釈する。
 * http/https 以外や解釈不能な入力は null を返す。
 */
export function normalizeRouteInput(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    return routeFromUrl(new URL(candidate));
  } catch {
    return null;
  }
}

/** 保存済みの値が正規形のルートかどうか。 */
export function isCanonicalRoute(value: string): boolean {
  try {
    return routeFromUrl(new URL(value)) === value;
  } catch {
    return false;
  }
}

/**
 * ページURLがルートに当てはまる時、その一致の長さ（パスの文字数）を返す。
 * 当てはまらなければ -1。origin は完全一致、パスはセグメントの境界で前方一致
 * （/docs は /docs と /docs/... に当てはまり、/docsx には当てはまらない）。
 */
export function routeMatchLength(route: string, pageUrl: URL): number {
  let routeUrl: URL;
  try {
    routeUrl = new URL(route);
  } catch {
    return -1;
  }
  if (routeUrl.origin !== pageUrl.origin) return -1;
  const routePath = routeUrl.pathname.replace(/\/+$/u, "");
  if (routePath.length === 0) return 0;
  const pagePath = pageUrl.pathname;
  if (pagePath === routePath || pagePath.startsWith(`${routePath}/`)) {
    return routePath.length;
  }
  return -1;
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
