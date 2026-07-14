import {
  clearGitHubToken,
  getGitHubToken,
  setGitHubToken,
  type AsyncTokenStorage,
} from "./token";

function createTokenStorage(initial: Record<string, unknown> = {}): {
  area: AsyncTokenStorage;
  values: Record<string, unknown>;
} {
  const values = { ...initial };
  return {
    values,
    area: {
      async get(key) {
        return { [key]: values[key] };
      },
      async set(items) {
        Object.assign(values, items);
      },
      async remove(key) {
        delete values[key];
      },
    },
  };
}

describe("GitHub token storage", () => {
  it("stores and reads a token from the provided local storage boundary", async () => {
    const { area, values } = createTokenStorage();

    await setGitHubToken("secret-token", area);

    expect(values).toEqual({ githubAccessToken: "secret-token" });
    await expect(getGitHubToken(area)).resolves.toBe("secret-token");
  });

  it("normalizes surrounding whitespace before persistence", async () => {
    const { area, values } = createTokenStorage();

    await setGitHubToken("  secret-token\n", area);

    expect(values).toEqual({ githubAccessToken: "secret-token" });
    await expect(
      getGitHubToken(
        createTokenStorage({ githubAccessToken: "  legacy-token\n" }).area,
      ),
    ).resolves.toBe("legacy-token");
  });

  it("returns null for missing or invalid stored values", async () => {
    await expect(getGitHubToken(createTokenStorage().area)).resolves.toBeNull();
    await expect(
      getGitHubToken(createTokenStorage({ githubAccessToken: 123 }).area),
    ).resolves.toBeNull();
    await expect(
      getGitHubToken(createTokenStorage({ githubAccessToken: "  " }).area),
    ).resolves.toBeNull();
  });

  it("rejects empty tokens", async () => {
    await expect(setGitHubToken("", createTokenStorage().area)).rejects.toThrow(
      "must not be empty",
    );
  });

  it("clears the stored token", async () => {
    const { area, values } = createTokenStorage({ githubAccessToken: "secret-token" });

    await clearGitHubToken(area);

    expect(values).toEqual({});
  });
});
