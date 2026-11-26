import {
  createDefaultSettings,
  formatRepositoryTarget,
  getSettings,
  parseStoredSettings,
  resolveRepositoryForUrl,
  restrictStorageToTrustedContexts,
  setSettings,
  type AsyncKeyValueStorage,
  type ExtensionSettings,
} from "./settings";

function createStorage(initial: Record<string, unknown> = {}): {
  area: AsyncKeyValueStorage;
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
    },
  };
}

function createSettings(): ExtensionSettings {
  return {
    repositoryByOrigin: {
      "https://app.example.com": { owner: "octo-org", repo: "feedback" },
    },
    labelMapping: {
      Bug: "bug",
      UI: "ui",
      Content: "content",
      Improvement: "enhancement",
    },
  };
}

describe("settings storage", () => {
  it("uses engineering-facing GitHub label defaults for new settings", () => {
    expect(createDefaultSettings().labelMapping).toEqual({
      Bug: "bug",
      UI: "ui",
      Content: "content",
      Improvement: "enhancement",
    });
  });

  it("returns independent defaults when no settings are stored", async () => {
    const { area } = createStorage();

    const first = await getSettings(area);
    first.labelMapping.Bug = "changed";
    const second = await getSettings(area);

    expect(second).toEqual(createDefaultSettings());
  });

  it("validates, trims, and stores settings", async () => {
    const { area, values } = createStorage();
    const settings = createSettings();
    settings.repositoryByOrigin["https://app.example.com"] = {
      owner: " octo-org ",
      repo: " feedback ",
    };
    settings.labelMapping.Bug = " bug ";

    await setSettings(settings, area);

    expect(values.settings).toEqual({
      ...createSettings(),
      repositoryByOrigin: {
        "https://app.example.com": { owner: "octo-org", repo: "feedback" },
      },
    });
  });

  it("stores origin+path routes and keeps them after reload", async () => {
    const { area } = createStorage();
    const settings = createSettings();
    settings.repositoryByOrigin["https://app.example.com/docs"] = {
      owner: "octo-org",
      repo: "docs",
    };

    await setSettings(settings, area);

    expect((await getSettings(area)).repositoryByOrigin).toEqual({
      "https://app.example.com": { owner: "octo-org", repo: "feedback" },
      "https://app.example.com/docs": { owner: "octo-org", repo: "docs" },
    });
  });

  it("rejects non-canonical routes and malformed repositories", async () => {
    const { area } = createStorage();
    const invalidRoute = createSettings();
    invalidRoute.repositoryByOrigin["https://app.example.com/path?q=1"] = {
      owner: "octo-org",
      repo: "feedback",
    };

    await expect(setSettings(invalidRoute, area)).rejects.toThrow("Invalid repository route");

    const invalidRepository = createSettings();
    const repository = invalidRepository.repositoryByOrigin["https://app.example.com"];
    if (!repository) {
      throw new Error("Expected the repository fixture to exist");
    }
    repository.repo = "a/b";
    await expect(setSettings(invalidRepository, area)).rejects.toThrow(
      "Invalid repository target",
    );

    const invalidDelimiter = createSettings();
    const delimiterRepository =
      invalidDelimiter.repositoryByOrigin["https://app.example.com"];
    if (!delimiterRepository) {
      throw new Error("Expected the repository fixture to exist");
    }
    delimiterRepository.owner = "octo org";
    await expect(setSettings(invalidDelimiter, area)).rejects.toThrow(
      "Invalid repository target",
    );
  });
});

describe("settings schema", () => {
  it("salvages valid stored entries and fills all four label keys", () => {
    expect(
      parseStoredSettings({
        repositoryByOrigin: {
          "https://valid.example": { owner: "owner", repo: "repo" },
          "https://valid.example/docs": { owner: "owner", repo: "docs" },
          "https://invalid.example/path/": { owner: "ignored", repo: "ignored" },
        },
        labelMapping: { Bug: " defect " },
      }),
    ).toEqual({
      repositoryByOrigin: {
        "https://valid.example": { owner: "owner", repo: "repo" },
        "https://valid.example/docs": { owner: "owner", repo: "docs" },
      },
      labelMapping: {
        Bug: "defect",
        UI: "ui",
        Content: "content",
        Improvement: "enhancement",
      },
    });
  });

  it("preserves explicitly empty labels in a partially configured mapping", () => {
    expect(
      parseStoredSettings({
        labelMapping: { Bug: "defect", UI: "", Content: "", Improvement: "enhancement" },
      }).labelMapping,
    ).toEqual({
      Bug: "defect",
      UI: "",
      Content: "",
      Improvement: "enhancement",
    });
  });

  it("uses exact origins without subdomain matching", () => {
    const settings = createSettings();

    expect(resolveRepositoryForUrl(settings, "https://app.example.com")).toEqual({
      owner: "octo-org",
      repo: "feedback",
    });
    expect(resolveRepositoryForUrl(settings, "https://sub.app.example.com")).toBeNull();
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/path?q=1")).toEqual({
      owner: "octo-org",
      repo: "feedback",
    });
    expect(resolveRepositoryForUrl(settings, "not a url")).toBeNull();
    expect(formatRepositoryTarget({ owner: "octo-org", repo: "feedback" })).toBe(
      "octo-org/feedback",
    );
  });

  it("prefers the longest path route and falls back to the origin route", () => {
    const settings = createSettings();
    settings.repositoryByOrigin["https://app.example.com/docs"] = {
      owner: "octo-org",
      repo: "docs",
    };
    settings.repositoryByOrigin["https://app.example.com/docs/lessons"] = {
      owner: "octo-org",
      repo: "lessons",
    };

    expect(
      resolveRepositoryForUrl(settings, "https://app.example.com/docs/lessons/web-app/HTML-CSS_01"),
    ).toEqual({ owner: "octo-org", repo: "lessons" });
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/docs/intro")).toEqual({
      owner: "octo-org",
      repo: "docs",
    });
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/docs")).toEqual({
      owner: "octo-org",
      repo: "docs",
    });
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/docsx")).toEqual({
      owner: "octo-org",
      repo: "feedback",
    });
  });

  it("returns null when only path routes exist and none match", () => {
    const settings = createSettings();
    settings.repositoryByOrigin = {
      "https://app.example.com/docs": { owner: "octo-org", repo: "docs" },
    };

    expect(resolveRepositoryForUrl(settings, "https://app.example.com/blog")).toBeNull();
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/")).toBeNull();
  });
});

describe("storage access", () => {
  it("restricts local and session storage to trusted extension contexts", async () => {
    const localCalls: unknown[] = [];
    const sessionCalls: unknown[] = [];

    await restrictStorageToTrustedContexts({
      local: {
        async setAccessLevel(options) {
          localCalls.push(options);
        },
      },
      session: {
        async setAccessLevel(options) {
          sessionCalls.push(options);
        },
      },
    });

    expect(localCalls).toEqual([{ accessLevel: "TRUSTED_CONTEXTS" }]);
    expect(sessionCalls).toEqual([{ accessLevel: "TRUSTED_CONTEXTS" }]);
  });

  it("propagates an access restriction failure instead of failing open", async () => {
    await expect(
      restrictStorageToTrustedContexts({
        local: { setAccessLevel: () => Promise.reject(new Error("denied")) },
      }),
    ).rejects.toThrow("denied");
  });

  it("rejects when trusted-context access control is unavailable", async () => {
    await expect(
      restrictStorageToTrustedContexts({ local: {} }),
    ).rejects.toThrow("access control is unavailable");
  });
});
