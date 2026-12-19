import { describe, expect, it } from "vitest";

import { FakeDriver } from "./fake-driver";

const frame = { x: 10, y: 20, w: 300, h: 200 };

describe("FakeDriver", () => {
  it("gives a snapshot of a window", () => {
    const driver = new FakeDriver();
    driver.add(1, { title: "Notes" });
    expect(driver.snapshot(1)).toStrictEqual({
      id: 1,
      bundleID: "com.example.app",
      appName: "App",
      title: "Notes",
      isStandard: true,
      isResizable: true,
    });
  });

  it("reflects changes made from outside", () => {
    const driver = new FakeDriver();
    driver.add(1);
    driver.update(1, { hidden: "minimized", frame });
    expect(driver.snapshot(1)?.hidden).toBe("minimized");
    expect(driver.getFrame(1)).toEqual(frame);

    driver.update(1, { hidden: undefined });
    expect(driver.snapshot(1)?.hidden).toBeUndefined();
    expect(driver.calls).toEqual([]);
  });

  it("sets frames", () => {
    const driver = new FakeDriver();
    driver.add(1);
    expect(driver.setFrame(1, frame)).toBe(true);
    expect(driver.getFrame(1)).toEqual(frame);
  });

  it("keeps a window at its minimum size, and still reports success", () => {
    const driver = new FakeDriver();
    driver.add(1, { minSize: { w: 500, h: 100 } });
    expect(driver.setFrame(1, frame)).toBe(true);
    expect(driver.getFrame(1)).toEqual({ ...frame, w: 500 });
  });

  it("leaves an immovable window where it is, and still reports success", () => {
    const driver = new FakeDriver();
    driver.add(1, { immovable: true });
    expect(driver.setFrame(1, frame)).toBe(true);
    expect(driver.getFrame(1)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it("minimizes and unminimizes windows", () => {
    const driver = new FakeDriver();
    driver.add(1);
    expect(driver.minimize(1)).toBe(true);
    expect(driver.snapshot(1)?.hidden).toBe("minimized");
    expect(driver.unminimize(1)).toBe(true);
    expect(driver.snapshot(1)?.hidden).toBeUndefined();
    expect(driver.minimize(2)).toBe(false);
    expect(driver.calls).toEqual([
      { method: "minimize", id: 1 },
      { method: "unminimize", id: 1 },
      { method: "minimize", id: 2 },
    ]);
  });

  it("leaves a window hidden for another reason when unminimizing it", () => {
    const driver = new FakeDriver();
    driver.add(1, { hidden: "app-hidden" });
    driver.unminimize(1);
    expect(driver.snapshot(1)?.hidden).toBe("app-hidden");
  });

  it("can't find a window that's gone", () => {
    const driver = new FakeDriver();
    driver.add(1);
    driver.remove(1);
    expect(driver.snapshot(1)).toBeNull();
    expect(driver.getFrame(1)).toBeNull();
    expect(driver.setFrame(1, frame)).toBe(false);
    expect(() => {
      driver.raise(1);
    }).not.toThrow();
  });

  it("focuses windows without changing which one is focused", () => {
    const driver = new FakeDriver();
    driver.add(1);
    driver.focusedId = 2;
    expect(driver.focus(1)).toBe(true);
    expect(driver.focus(9)).toBe(false);
    expect(driver.focused()).toBe(2);
  });

  it("records calls in order", () => {
    const driver = new FakeDriver();
    driver.add(1);
    driver.raise(1);
    driver.setFrame(1, frame);
    driver.raise(2);
    expect(driver.calls).toEqual([
      { method: "raise", id: 1 },
      { method: "setFrame", id: 1, frame },
      { method: "raise", id: 2 },
    ]);
  });
});
