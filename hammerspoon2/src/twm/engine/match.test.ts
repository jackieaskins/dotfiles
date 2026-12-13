import { describe, expect, it } from "vitest";

import { matchesWindow } from "./match";

const win = {
  bundleID: "com.google.Chrome",
  appName: "Google Chrome",
  title: "My app - localhost:3000",
};
const app = win.bundleID;

describe("matchesWindow", () => {
  it("matches the bundle ID", () => {
    expect(matchesWindow({ app }, win)).toBe(true);
    expect(matchesWindow({ app: "com.apple.Safari" }, win)).toBe(false);
  });

  it("matches the app name only when there's no bundle ID", () => {
    const matcher = { app: "Google Chrome" };
    expect(matchesWindow(matcher, win)).toBe(false);
    expect(matchesWindow(matcher, { ...win, bundleID: null })).toBe(true);
  });

  it("matches a string title exactly", () => {
    expect(matchesWindow({ app, title: win.title }, win)).toBe(true);
    expect(matchesWindow({ app, title: "localhost" }, win)).toBe(false);
    expect(matchesWindow({ app, title: "" }, { ...win, title: "" })).toBe(true);
  });

  it("matches a RegExp anywhere in the title", () => {
    expect(matchesWindow({ app, title: /localhost/ }, win)).toBe(true);
    expect(matchesWindow({ app, title: /^localhost/ }, win)).toBe(false);
  });

  it("gives the same answer every time for a global RegExp", () => {
    const matcher = { app, title: /localhost/g };
    expect(matchesWindow(matcher, win)).toBe(true);
    expect(matchesWindow(matcher, win)).toBe(true);
  });

  it("needs both the app and the title to match", () => {
    expect(
      matchesWindow({ app: "com.apple.Safari", title: /localhost/ }, win),
    ).toBe(false);
  });
});
