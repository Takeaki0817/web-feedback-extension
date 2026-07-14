import type { AsyncKeyValueStorage } from "./settings";

export const GITHUB_TOKEN_STORAGE_KEY = "githubAccessToken";

export type AsyncTokenStorage = AsyncKeyValueStorage & {
  remove(key: string): Promise<void>;
};

export async function getGitHubToken(
  storage: AsyncTokenStorage = chrome.storage.local,
): Promise<string | null> {
  const stored = await storage.get(GITHUB_TOKEN_STORAGE_KEY);
  const token = stored[GITHUB_TOKEN_STORAGE_KEY];
  if (typeof token !== "string") {
    return null;
  }

  const normalized = token.trim();
  return normalized.length > 0 ? normalized : null;
}

export async function setGitHubToken(
  token: string,
  storage: AsyncTokenStorage = chrome.storage.local,
): Promise<void> {
  const normalized = token.trim();
  if (normalized.length === 0) {
    throw new TypeError("GitHub token must not be empty");
  }

  await storage.set({ [GITHUB_TOKEN_STORAGE_KEY]: normalized });
}

export async function clearGitHubToken(
  storage: AsyncTokenStorage = chrome.storage.local,
): Promise<void> {
  await storage.remove(GITHUB_TOKEN_STORAGE_KEY);
}
