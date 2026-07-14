import { GithubApi, formatRepository, parseRepository } from "./github-api";

describe("repository parsing", () => {
  it("parses and formats owner/repository", () => {
    expect(formatRepository(parseRepository("openai/codex"))).toBe("openai/codex");
  });

  it("rejects repository URLs", () => {
    expect(() => parseRepository("https://github.com/openai/codex")).toThrow();
  });
});

describe("GithubApi", () => {
  it("calls fetch with the global receiver and a supported API version", async () => {
    let apiVersion: string | null = null;
    const request = function request(this: unknown, _input, init) {
      expect(this).toBe(globalThis);
      apiVersion = new Headers(init?.headers).get("X-GitHub-Api-Version");
      return Promise.resolve(Response.json({ login: "octocat" }));
    } as typeof fetch;
    const api = new GithubApi("token", request);

    await expect(api.getViewer()).resolves.toEqual({ login: "octocat" });
    expect(apiVersion).toBe("2026-03-10");
  });

  it("does not expose a token in an API error", async () => {
    const request: typeof fetch = () => Promise.resolve(
      new Response(JSON.stringify({ message: "Bad credentials token-secret" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const api = new GithubApi("token-secret", request);

    await expect(api.getViewer()).rejects.not.toThrow("token-secret");
  });

  it("maps network failures to a retryable API error", async () => {
    const request: typeof fetch = () => Promise.reject(new TypeError("offline"));
    const api = new GithubApi("token", request);

    await expect(api.getViewer()).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });

  it("returns the canonical repository name and label permission", async () => {
    const api = new GithubApi("token", () =>
      Promise.resolve(
        Response.json({
          full_name: "Octo-Org/Feedback",
          has_issues: true,
          archived: false,
          permissions: { pull: true, push: false },
        }),
      ));

    await expect(api.getRepository({ owner: "octo-org", repo: "feedback" })).resolves.toEqual({
      fullName: "Octo-Org/Feedback",
      hasIssues: true,
      archived: false,
      canApplyLabels: false,
    });
  });

  it("parses labels from the current Issue response", async () => {
    const api = new GithubApi("token", () =>
      Promise.resolve(
        Response.json({
          number: 42,
          title: "Current title",
          html_url: "https://github.com/Octo-Org/Feedback/issues/42",
          url: "https://api.github.com/repos/Octo-Org/Feedback/issues/42",
          body: "Current body",
          labels: [{ name: "bug" }, "triage"],
        }),
      ));

    await expect(
      api.getIssue({ owner: "Octo-Org", repo: "Feedback" }, 42),
    ).resolves.toMatchObject({ labels: ["bug", "triage"] });
  });

  it("loads repository labels beyond the first 100 results", async () => {
    const requestedPages: string[] = [];
    const api = new GithubApi("token", (url) => {
      const page = new URL(String(url)).searchParams.get("page") ?? "1";
      requestedPages.push(page);
      const labels = page === "1"
        ? Array.from({ length: 100 }, (_, index) => ({ name: `label-${index}` }))
        : [{ name: "mapped-label" }];
      return Promise.resolve(Response.json(labels));
    });

    await expect(api.listLabels({ owner: "openai", repo: "codex" })).resolves.toContain(
      "mapped-label",
    );
    expect(requestedPages).toEqual(["1", "2"]);
  });

  it("fails safely when repository label pagination reaches its bound", async () => {
    let requestCount = 0;
    const api = new GithubApi("token", () => {
      requestCount += 1;
      return Promise.resolve(
        Response.json(Array.from({ length: 100 }, (_, index) => ({ name: `label-${index}` }))),
      );
    });

    await expect(api.listLabels({ owner: "openai", repo: "codex" })).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
    expect(requestCount).toBe(100);
  });

  it("finds an existing issue by its hidden operation marker", async () => {
    let requestedUrl = "";
    const request: typeof fetch = (url) => {
      requestedUrl = String(url);
      return Promise.resolve(
        Response.json([
          {
            number: 42,
            title: "Recovered report",
            html_url: "https://github.com/openai/codex/issues/42",
            url: "https://api.github.com/repos/openai/codex/issues/42",
            body: "report\n<!-- web-feedback-operation:op-123 -->",
            labels: [],
          },
        ]),
      );
    };
    const api = new GithubApi("token", request);

    await expect(
      api.findIssueByOperationMarker(
        { owner: "openai", repo: "codex" },
        "<!-- web-feedback-operation:op-123 -->",
        "octocat",
      ),
    ).resolves.toMatchObject({ number: 42 });
    expect(new URL(requestedUrl).searchParams.get("creator")).toBe("octocat");
    expect(requestedUrl).not.toContain("%40me");
  });

  it("ignores pull requests while recovering an operation", async () => {
    const request: typeof fetch = () => Promise.resolve(
      Response.json([
        {
          number: 42,
          html_url: "https://github.com/openai/codex/pull/42",
          url: "https://api.github.com/repos/openai/codex/issues/42",
          body: "<!-- web-feedback-operation:op-123 -->",
          labels: [],
        },
      ]),
    );
    const api = new GithubApi("token", request);

    await expect(
      api.findIssueByOperationMarker(
        { owner: "openai", repo: "codex" },
        "<!-- web-feedback-operation:op-123 -->",
        "octocat",
      ),
    ).resolves.toBeNull();
  });

  it("continues duplicate recovery beyond older Issues without trusting local timestamps", async () => {
    const requestedPages: string[] = [];
    const api = new GithubApi("token", (url) => {
      const page = new URL(String(url)).searchParams.get("page") ?? "1";
      requestedPages.push(page);
      if (page === "1") {
        return Promise.resolve(
          Response.json(
            Array.from({ length: 100 }, (_, index) => ({
              number: 1_000 + index,
              body: "unrelated",
              created_at: "2020-01-01T00:00:00Z",
            })),
          ),
        );
      }
      return Promise.resolve(
        Response.json([
          {
            number: 42,
            title: "Recovered report",
            html_url: "https://github.com/openai/codex/issues/42",
            url: "https://api.github.com/repos/openai/codex/issues/42",
            body: "report\n<!-- web-feedback-operation:op-123 -->",
            labels: [],
            created_at: "2026-07-13T00:30:00Z",
          },
        ]),
      );
    });

    await expect(
      api.findIssueByOperationMarker(
        { owner: "openai", repo: "codex" },
        "<!-- web-feedback-operation:op-123 -->",
        "octocat",
      ),
    ).resolves.toMatchObject({ number: 42 });
    expect(requestedPages).toEqual(["1", "2"]);
  });

  it("fails safely instead of creating a duplicate after the recovery scan bound", async () => {
    let requestCount = 0;
    const api = new GithubApi("token", () => {
      requestCount += 1;
      return Promise.resolve(
        Response.json(
          Array.from({ length: 100 }, (_, index) => ({
            number: requestCount * 100 + index,
            body: "unrelated",
          })),
        ),
      );
    });

    await expect(
      api.findIssueByOperationMarker(
        { owner: "openai", repo: "codex" },
        "<!-- web-feedback-operation:op-123 -->",
        "octocat",
      ),
    ).rejects.toMatchObject({ code: "GITHUB_API_ERROR", retryable: true });
    expect(requestCount).toBe(100);
  });
});

describe("GithubApi error status classification", () => {
  function apiRespondingWith(
    status: number,
    options: { message?: string; headers?: Record<string, string> } = {},
  ): GithubApi {
    const message = options.message ?? `status ${status}`;
    const request: typeof fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ message }), {
          status,
          headers: { "Content-Type": "application/json", ...options.headers },
        }),
      );
    return new GithubApi("token", request);
  }

  it("maps 401 to a non-retryable authentication error", async () => {
    await expect(apiRespondingWith(401).getViewer()).rejects.toMatchObject({
      code: "GITHUB_NOT_AUTHENTICATED",
      retryable: false,
    });
  });

  it("maps a permission 403 and 404 to GITHUB_PERMISSION_DENIED", async () => {
    await expect(
      apiRespondingWith(403, { message: "Must have push access to repository" }).getViewer(),
    ).rejects.toMatchObject({
      code: "GITHUB_PERMISSION_DENIED",
      retryable: false,
    });
    await expect(apiRespondingWith(404).getViewer()).rejects.toMatchObject({
      code: "GITHUB_PERMISSION_DENIED",
      retryable: false,
    });
  });

  it("treats a primary rate limit 403 (x-ratelimit-remaining: 0) as retryable", async () => {
    // 中立な本文にして、retryable 判定がヘッダ単独で成立することを示す。
    await expect(
      apiRespondingWith(403, {
        message: "status 403",
        headers: { "x-ratelimit-remaining": "0" },
      }).getViewer(),
    ).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });

  it("treats a secondary rate limit 403 (retry-after header) as retryable", async () => {
    // 中立な本文にして、retryable 判定がヘッダ単独で成立することを示す。
    await expect(
      apiRespondingWith(403, {
        message: "status 403",
        headers: { "retry-after": "60" },
      }).getViewer(),
    ).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });

  it("treats a rate-limit-worded 403 without headers as retryable", async () => {
    await expect(
      apiRespondingWith(403, { message: "You have exceeded a secondary rate limit" }).getViewer(),
    ).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });

  it("treats a 422 validation failure as non-retryable", async () => {
    await expect(apiRespondingWith(422).getViewer()).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: false,
    });
  });

  it("treats 429 and 5xx responses as retryable", async () => {
    await expect(apiRespondingWith(429).getViewer()).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
    await expect(apiRespondingWith(500).getViewer()).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
    await expect(apiRespondingWith(503).getViewer()).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });
});
