import { ISSUE_KINDS, type IssueKind } from "../shared/contracts";
import {
  GITHUB_OWNER_PATTERN,
  GITHUB_REPOSITORY_PATTERN,
} from "../shared/github-repository";
import { isCanonicalRoute, routeMatchLength } from "../shared/url-normalization";

export const SETTINGS_STORAGE_KEY = "settings";

export type RepositoryTarget = {
  owner: string;
  repo: string;
};

export type LabelMapping = Record<IssueKind, string>;

export type ExtensionSettings = {
  // キーは送信先ルート（origin、または origin + パスの前置き。例:
  // https://portal.example.com/docs）。保存済みデータとの互換のため項目名は据え置く。
  repositoryByOrigin: Record<string, RepositoryTarget>;
  labelMapping: LabelMapping;
};

export type AsyncKeyValueStorage = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
};

type AccessControlledStorageArea = {
  setAccessLevel?: (options: {
    accessLevel: "TRUSTED_CONTEXTS";
  }) => Promise<void>;
};

export type AccessControlledStorage = {
  local: AccessControlledStorageArea;
  session?: AccessControlledStorageArea;
};

export const DEFAULT_LABEL_MAPPING: LabelMapping = {
  Bug: "bug",
  UI: "ui",
  Content: "content",
  Improvement: "enhancement",
};

export function createDefaultSettings(): ExtensionSettings {
  return {
    repositoryByOrigin: {},
    labelMapping: { ...DEFAULT_LABEL_MAPPING },
  };
}

export function parseStoredSettings(value: unknown): ExtensionSettings {
  if (!isRecord(value)) {
    return createDefaultSettings();
  }

  return {
    repositoryByOrigin: parseRepositoryMappings(value.repositoryByOrigin),
    labelMapping: parseLabelMapping(value.labelMapping),
  };
}

export function validateSettings(settings: ExtensionSettings): ExtensionSettings {
  const repositoryByOrigin: Record<string, RepositoryTarget> = {};

  for (const [origin, target] of Object.entries(settings.repositoryByOrigin)) {
    if (!isCanonicalRoute(origin)) {
      throw new TypeError(`Invalid repository route: ${origin}`);
    }

    const normalizedTarget = normalizeRepositoryTarget(target);
    if (!normalizedTarget) {
      throw new TypeError(`Invalid repository target for origin: ${origin}`);
    }

    repositoryByOrigin[origin] = normalizedTarget;
  }

  const labelMapping = {} as LabelMapping;
  for (const kind of ISSUE_KINDS) {
    const label = settings.labelMapping[kind];
    if (typeof label !== "string") {
      throw new TypeError(`Invalid label mapping for issue kind: ${kind}`);
    }
    labelMapping[kind] = label.trim();
  }

  return { repositoryByOrigin, labelMapping };
}

export async function getSettings(
  storage: AsyncKeyValueStorage = chrome.storage.local,
): Promise<ExtensionSettings> {
  const stored = await storage.get(SETTINGS_STORAGE_KEY);
  return parseStoredSettings(stored[SETTINGS_STORAGE_KEY]);
}

export async function setSettings(
  settings: ExtensionSettings,
  storage: AsyncKeyValueStorage = chrome.storage.local,
): Promise<void> {
  const validated = validateSettings(settings);
  await storage.set({ [SETTINGS_STORAGE_KEY]: validated });
}

/**
 * ページURLに当てはまる送信先のうち、パスが最も長く一致するものを返す。
 * origin だけのルートは、より具体的なパスのルートが無い時の受け皿になる。
 */
export function resolveRepositoryForUrl(
  settings: ExtensionSettings,
  url: string,
): RepositoryTarget | null {
  let pageUrl: URL;
  try {
    pageUrl = new URL(url);
  } catch {
    return null;
  }

  let best: { length: number; target: RepositoryTarget } | null = null;
  for (const [route, target] of Object.entries(settings.repositoryByOrigin)) {
    const length = routeMatchLength(route, pageUrl);
    if (length >= 0 && (best === null || length > best.length)) {
      best = { length, target };
    }
  }
  return best?.target ?? null;
}

export function formatRepositoryTarget(target: RepositoryTarget): string {
  return `${target.owner}/${target.repo}`;
}

export async function restrictStorageToTrustedContexts(
  storage: AccessControlledStorage = chrome.storage,
): Promise<void> {
  const areas = [storage.local, storage.session].filter(
    (area): area is AccessControlledStorageArea => area !== undefined,
  );

  await Promise.all(
    areas.map((area) => {
      if (typeof area.setAccessLevel !== "function") {
        throw new Error("Trusted-context storage access control is unavailable");
      }
      return area.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    }),
  );
}

function parseRepositoryMappings(value: unknown): Record<string, RepositoryTarget> {
  if (!isRecord(value)) {
    return {};
  }

  const mappings: Record<string, RepositoryTarget> = {};
  for (const [origin, target] of Object.entries(value)) {
    const parsedTarget = normalizeRepositoryTarget(target);
    if (isCanonicalRoute(origin) && parsedTarget) {
      mappings[origin] = parsedTarget;
    }
  }
  return mappings;
}

export function normalizeRepositoryTarget(value: unknown): RepositoryTarget | null {
  if (
    !isRecord(value) ||
    typeof value.owner !== "string" ||
    typeof value.repo !== "string"
  ) {
    return null;
  }

  const owner = value.owner.trim();
  const repo = value.repo.trim();
  if (
    !GITHUB_OWNER_PATTERN.test(owner) ||
    !GITHUB_REPOSITORY_PATTERN.test(repo) ||
    repo.endsWith(".git")
  ) {
    return null;
  }

  return { owner, repo };
}

export function isRepositoryTarget(value: unknown): value is RepositoryTarget {
  const normalized = normalizeRepositoryTarget(value);
  return (
    normalized !== null &&
    isRecord(value) &&
    value.owner === normalized.owner &&
    value.repo === normalized.repo
  );
}

function parseLabelMapping(value: unknown): LabelMapping {
  const mapping = { ...DEFAULT_LABEL_MAPPING };
  if (!isRecord(value)) {
    return mapping;
  }

  let allKeysPresent = true;
  let hasNonEmptyLabel = false;
  for (const kind of ISSUE_KINDS) {
    const label = value[kind];
    if (typeof label !== "string") {
      allKeysPresent = false;
      continue;
    }
    const normalized = label.trim();
    mapping[kind] = normalized;
    if (normalized) hasNonEmptyLabel = true;
  }

  // Migrate the all-empty mapping written by older builds to the new defaults.
  if (allKeysPresent && !hasNonEmptyLabel) return { ...DEFAULT_LABEL_MAPPING };

  return mapping;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
