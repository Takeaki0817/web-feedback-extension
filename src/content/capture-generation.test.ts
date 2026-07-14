import { CaptureGenerationGuard } from "./capture-generation";

describe("CaptureGenerationGuard", () => {
  it("invalidates an in-flight capture when selection restarts", () => {
    const guard = new CaptureGenerationGuard();
    const firstCapture = guard.start();

    guard.invalidate();
    const secondCapture = guard.start();

    expect(guard.isCurrent(firstCapture)).toBe(false);
    expect(guard.isCurrent(secondCapture)).toBe(true);
  });

  it("accepts only the most recently started capture", () => {
    const guard = new CaptureGenerationGuard();
    const firstCapture = guard.start();
    const secondCapture = guard.start();

    expect(guard.isCurrent(firstCapture)).toBe(false);
    expect(guard.isCurrent(secondCapture)).toBe(true);
  });
});
