const SENSITIVE_QUERY_KEY = /(?:access|auth|code|credential|key|password|secret|session|signature|token)/iu;

export function sanitizePageUrl(value: string): string {
  const url = new URL(value);
  url.username = "";
  url.password = "";
  url.hash = "";

  for (const key of [...url.searchParams.keys()]) {
    if (SENSITIVE_QUERY_KEY.test(key)) {
      url.searchParams.set(key, "[redacted]");
    }
  }

  return url.toString();
}

export function detectBrowserLabel(userAgent: string): string {
  const edge = /Edg\/([\d.]+)/u.exec(userAgent);
  if (edge?.[1]) {
    return `Edge ${edge[1]}`;
  }
  const chrome = /Chrome\/([\d.]+)/u.exec(userAgent);
  if (chrome?.[1]) {
    return `Chrome ${chrome[1]}`;
  }
  return "Chromium browser";
}
