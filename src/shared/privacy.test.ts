import { detectBrowserLabel, sanitizePageUrl } from "./privacy";

describe("sanitizePageUrl", () => {
  it("removes fragments and redacts sensitive query values", () => {
    expect(
      sanitizePageUrl("https://example.com/path?view=list&access_token=secret#section"),
    ).toBe("https://example.com/path?view=list&access_token=%5Bredacted%5D");
  });

  it("removes URL credentials", () => {
    expect(sanitizePageUrl("https://user:password@example.com/path")).toBe(
      "https://example.com/path",
    );
  });
});

describe("detectBrowserLabel", () => {
  it("prefers the Edge token", () => {
    expect(detectBrowserLabel("Chrome/140.0 Edg/140.0")).toBe("Edge 140.0");
  });

  it("reports an unknown Chromium user agent without inventing a version", () => {
    expect(detectBrowserLabel("ExampleBrowser/1.0")).toBe("Chromium browser");
  });
});
