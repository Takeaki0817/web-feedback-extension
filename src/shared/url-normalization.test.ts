import { describe, expect, it } from "vitest";
import {
  isCanonicalRoute,
  normalizeRepositoryInput,
  normalizeRouteInput,
  routeMatchLength,
} from "./url-normalization";

describe("normalizeRouteInput", () => {
  it("keeps the path as a prefix and drops query, hash, and trailing slash", () => {
    expect(normalizeRouteInput("https://portal.example.com/docs/?q=1#x")).toBe(
      "https://portal.example.com/docs",
    );
    expect(normalizeRouteInput("https://portal.example.com/docs/lessons/a")).toBe(
      "https://portal.example.com/docs/lessons/a",
    );
  });

  it("returns the bare origin for the root path", () => {
    expect(normalizeRouteInput("https://app.example.com")).toBe("https://app.example.com");
    expect(normalizeRouteInput("https://app.example.com/?q=1#x")).toBe("https://app.example.com");
  });

  it("preserves a non-default port", () => {
    expect(normalizeRouteInput("http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("assumes https for a bare host", () => {
    expect(normalizeRouteInput("app.example.com/docs")).toBe("https://app.example.com/docs");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeRouteInput("  https://app.example.com/x/  ")).toBe(
      "https://app.example.com/x",
    );
  });

  it("rejects non-http(s) schemes", () => {
    expect(normalizeRouteInput("ftp://example.com")).toBeNull();
    expect(normalizeRouteInput("javascript:alert(1)")).toBeNull();
  });

  it("rejects empty or unparsable input", () => {
    expect(normalizeRouteInput("")).toBeNull();
    expect(normalizeRouteInput("   ")).toBeNull();
    expect(normalizeRouteInput("https://")).toBeNull();
  });
});

describe("isCanonicalRoute", () => {
  it("accepts origins and origin+path routes in normalized form", () => {
    expect(isCanonicalRoute("https://app.example.com")).toBe(true);
    expect(isCanonicalRoute("https://portal.example.com/docs")).toBe(true);
  });

  it("rejects non-normalized forms", () => {
    expect(isCanonicalRoute("https://app.example.com/")).toBe(false);
    expect(isCanonicalRoute("https://app.example.com/docs/")).toBe(false);
    expect(isCanonicalRoute("https://app.example.com/docs?q=1")).toBe(false);
    expect(isCanonicalRoute("HTTPS://APP.example.com")).toBe(false);
    expect(isCanonicalRoute("ftp://example.com")).toBe(false);
    expect(isCanonicalRoute("not a url")).toBe(false);
  });
});

describe("routeMatchLength", () => {
  const page = new URL("https://portal.example.com/docs/lessons/a?x=1");

  it("matches an origin-only route with length 0", () => {
    expect(routeMatchLength("https://portal.example.com", page)).toBe(0);
  });

  it("matches a path prefix on segment boundaries", () => {
    expect(routeMatchLength("https://portal.example.com/docs", page)).toBe("/docs".length);
    expect(routeMatchLength("https://portal.example.com/docs/lessons/a", page)).toBe(
      "/docs/lessons/a".length,
    );
  });

  it("does not match partial segments, other paths, or other origins", () => {
    expect(routeMatchLength("https://portal.example.com/doc", page)).toBe(-1);
    expect(routeMatchLength("https://portal.example.com/blog", page)).toBe(-1);
    expect(routeMatchLength("https://other.example.com/docs", page)).toBe(-1);
    expect(routeMatchLength("http://portal.example.com/docs", page)).toBe(-1);
  });
});

describe("normalizeRepositoryInput", () => {
  it("keeps an already-canonical owner/repo unchanged", () => {
    expect(normalizeRepositoryInput("owner/repository")).toBe("owner/repository");
  });

  it("extracts owner/repo from a github.com URL with trailing path", () => {
    expect(normalizeRepositoryInput("https://github.com/owner/repo/issues/123")).toBe("owner/repo");
  });

  it("extracts owner/repo from a plain repo URL", () => {
    expect(normalizeRepositoryInput("https://github.com/owner/repo")).toBe("owner/repo");
  });

  it("strips a trailing .git suffix", () => {
    expect(normalizeRepositoryInput("https://github.com/owner/repo.git")).toBe("owner/repo");
    expect(normalizeRepositoryInput("owner/repo.git")).toBe("owner/repo");
  });

  it("handles the git@ SCP-style remote", () => {
    expect(normalizeRepositoryInput("git@github.com:owner/repo.git")).toBe("owner/repo");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeRepositoryInput("  owner/repo  ")).toBe("owner/repo");
  });

  it("rejects input with too few segments", () => {
    expect(normalizeRepositoryInput("owner")).toBeNull();
    expect(normalizeRepositoryInput("https://github.com/owner")).toBeNull();
  });

  it("rejects owner or repo violating GitHub naming rules", () => {
    expect(normalizeRepositoryInput("-bad/repo")).toBeNull();
    expect(normalizeRepositoryInput("owner/" + "a".repeat(101))).toBeNull();
  });

  it("rejects empty input", () => {
    expect(normalizeRepositoryInput("")).toBeNull();
    expect(normalizeRepositoryInput("   ")).toBeNull();
  });
});
