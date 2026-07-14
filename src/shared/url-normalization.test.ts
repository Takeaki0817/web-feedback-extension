import { describe, expect, it } from "vitest";
import { normalizeOriginInput, normalizeRepositoryInput } from "./url-normalization";

describe("normalizeOriginInput", () => {
  it("strips path, query, and hash from a full URL", () => {
    expect(normalizeOriginInput("https://app.example.com/some/path?q=1#x")).toBe(
      "https://app.example.com",
    );
  });

  it("keeps an already-canonical origin unchanged", () => {
    expect(normalizeOriginInput("https://app.example.com")).toBe("https://app.example.com");
  });

  it("preserves a non-default port", () => {
    expect(normalizeOriginInput("http://localhost:5173/test-page.html")).toBe(
      "http://localhost:5173",
    );
  });

  it("assumes https for a bare host", () => {
    expect(normalizeOriginInput("app.example.com/path")).toBe("https://app.example.com");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeOriginInput("  https://app.example.com/x  ")).toBe("https://app.example.com");
  });

  it("rejects non-http(s) schemes", () => {
    expect(normalizeOriginInput("ftp://example.com")).toBeNull();
    expect(normalizeOriginInput("javascript:alert(1)")).toBeNull();
  });

  it("rejects empty or unparsable input", () => {
    expect(normalizeOriginInput("")).toBeNull();
    expect(normalizeOriginInput("   ")).toBeNull();
    expect(normalizeOriginInput("https://")).toBeNull();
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
