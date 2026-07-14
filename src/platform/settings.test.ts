import {
  createDefaultSettings,
  formatRepositoryTarget,
  getSettings,
  parseStoredSettings,
  resolveRepositoryForOrigin,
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

  it("rejects non-canonical origins and malformed repositories", async () => {
    const { area } = createStorage();
    const invalidOrigin = createSettings();
    invalidOrigin.repositoryByOrigin["https://app.example.com/path"] = {
      owner: "octo-org",
      repo: "feedback",
    };

    await expect(setSettings(invalidOrigin, area)).rejects.toThrow("Invalid repository origin");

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
          "https://invalid.example/path": { owner: "ignored", repo: "ignored" },
        },
        labelMapping: { Bug: " defect " },
      }),
    ).toEqual({
      repositoryByOrigin: {
        "https://valid.example": { owner: "owner", repo: "repo" },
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

  it("uses exact origins without subdomain or path-prefix matching", () => {
    const settings = createSettings();

    expect(resolveRepositoryForOrigin(settings, "https://app.example.com")).toEqual({
      owner: "octo-org",
      repo: "feedback",
    });
    expect(resolveRepositoryForOrigin(settings, "https://sub.app.example.com")).toBeNull();
    expect(resolveRepositoryForUrl(settings, "https://app.example.com/path?q=1")).toEqual({
      owner: "octo-org",
      repo: "feedback",
    });
    expect(resolveRepositoryForUrl(settings, "not a url")).toBeNull();
    expect(formatRepositoryTarget({ owner: "octo-org", repo: "feedback" })).toBe(
      "octo-org/feedback",
    );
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
