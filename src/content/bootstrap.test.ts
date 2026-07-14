import { CONTENT_ROOT_ID, mountFeedbackController } from "./bootstrap";

describe("content script bootstrap", () => {
  it("mounts once and starts the controller only for BEGIN_SELECTION", async () => {
    let mountedHost: HTMLElement | null = null;
    let listener: ((message: unknown) => void) | null = null;
    let beginCount = 0;
    const host = { id: "", style: {} } as HTMLElement;
    const fakeDocument = {
      getElementById: (id: string) =>
        mountedHost?.id === id ? mountedHost : null,
      createElement: () => host,
      documentElement: {
        append: (element: HTMLElement) => {
          mountedHost = element;
        },
      },
    } as unknown as Document;
    const runtimeMessages = {
      addListener: (registered: (message: unknown) => void) => {
        listener = registered;
      },
    };
    const createController = () => ({
      begin: () => {
        beginCount += 1;
      },
    });

    expect(
      mountFeedbackController({
        document: fakeDocument,
        runtimeMessages,
        createController,
      }),
    ).toBe(true);
    expect(host.id).toBe(CONTENT_ROOT_ID);
    expect(host.style.pointerEvents).toBe("none");

    const registeredListener = listener as ((message: unknown) => void) | null;
    registeredListener?.({ type: "UNKNOWN" });
    registeredListener?.({ type: "BEGIN_SELECTION" });
    await Promise.resolve();
    expect(beginCount).toBe(1);

    expect(
      mountFeedbackController({
        document: fakeDocument,
        runtimeMessages,
        createController,
      }),
    ).toBe(false);
    expect(beginCount).toBe(1);
  });
});
