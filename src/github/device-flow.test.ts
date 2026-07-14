import { pollDeviceFlow, startDeviceFlow } from "./device-flow";

function jsonFetch(value: unknown, status = 200): typeof fetch {
  return () => Promise.resolve(Response.json(value, { status }));
}

describe("GitHub Device Flow", () => {
  it("starts authorization without a client secret", async () => {
    const result = await startDeviceFlow(
      "client-id",
      "public_repo",
      jsonFetch({
        device_code: "device-code",
        user_code: "ABCD-EFGH",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      }),
    );

    expect(result).toMatchObject({ userCode: "ABCD-EFGH", interval: 5 });
  });

  it("keeps polling while authorization is pending", async () => {
    await expect(
      pollDeviceFlow(
        "client-id",
        "device-code",
        5,
        jsonFetch({ error: "authorization_pending" }),
      ),
    ).resolves.toEqual({ status: "pending", interval: 5 });
  });

  it("uses GitHub's slower interval after a slow_down response", async () => {
    await expect(
      pollDeviceFlow(
        "client-id",
        "device-code",
        5,
        jsonFetch({ error: "slow_down", interval: 10 }),
      ),
    ).resolves.toEqual({ status: "pending", interval: 10 });
  });

  it("returns the access token after authorization", async () => {
    await expect(
      pollDeviceFlow(
        "client-id",
        "device-code",
        5,
        jsonFetch({ access_token: "token", scope: "public_repo" }),
      ),
    ).resolves.toEqual({ status: "authorized", accessToken: "token", scope: "public_repo" });
  });

  it("maps a network failure to a retryable authentication error", async () => {
    const request: typeof fetch = () => Promise.reject(new TypeError("offline"));

    await expect(startDeviceFlow("client-id", "public_repo", request)).rejects.toMatchObject({
      code: "GITHUB_API_ERROR",
      retryable: true,
    });
  });
});
