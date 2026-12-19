import { beforeEach, describe, expect, it } from "vitest";

import { FakeBackend } from "../engine/fake-backend";
import { fitDesktops } from "./desktops";
import { defineConfig, grid, space } from "./helpers";

const spaces = (count: number) =>
  Array.from({ length: count }, () => space(grid()));

const config = defineConfig({
  displays: { laptop: { uuid: "LAPTOP" }, desk: { uuid: "DESK" } },
  profiles: [
    {
      name: "both",
      screens: { laptop: { spaces: spaces(2) }, desk: { spaces: spaces(3) } },
    },
  ],
});

let backend: FakeBackend;
let logs: string[];

beforeEach(() => {
  backend = new FakeBackend();
  logs = [];
});

function fit(): Promise<void> {
  return fitDesktops(config, backend, (message) => logs.push(message));
}

const counts = () => backend.connected.map(({ desktops }) => desktops.length);

describe("fitDesktops", () => {
  it("adds desktops to each display that's missing some", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b"]);
    await fit();
    expect(counts()).toEqual([2, 3]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("added desktops 2, 4, 5.");
    expect(logs[0]).toContain("desktops 3, 4, 5 are on");
  });

  it("names the last shortcut if a desktop is added before others", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b", "c", "d"]);
    await fit();
    expect(logs[0]).toContain("added desktop 2.");
    expect(logs[0]).toContain("desktop 5 are on");
  });

  it("leaves displays that have as many as the profile lists", async () => {
    backend.addScreen("LAPTOP", ["a", "b"]);
    backend.addScreen("DESK", ["c", "d", "e"]);
    backend.fitError = new Error("Not to be called");
    await fit();
    expect(counts()).toEqual([2, 3]);
    expect(logs).toEqual([]);
  });

  it("removes the last desktops of each display that has extra", async () => {
    backend.addScreen("LAPTOP", ["a", "b", "c", "d"]);
    backend.addScreen("DESK", ["e", "f", "g", "h"]);
    await fit();
    expect(backend.connected.map(({ desktops }) => desktops)).toEqual([
      ["a", "b"],
      ["e", "f", "g"],
    ]);
    expect(logs).toEqual(["removed desktops 3, 4, 8"]);
  });

  it("adds desktops to one display and removes them from another", async () => {
    backend.addScreen("LAPTOP", ["a", "b", "c"]);
    backend.addScreen("DESK", ["d"]);
    await fit();
    expect(counts()).toEqual([2, 3]);
    expect(logs[0]).toBe("removed desktop 3");
    expect(logs[1]).toContain("added desktops 4, 5.");
  });

  it("keeps one desktop on a display with no spaces listed", async () => {
    const none = defineConfig({
      displays: { laptop: { uuid: "LAPTOP" } },
      profiles: [{ name: "none", screens: { laptop: { spaces: [] } } }],
    });
    backend.addScreen("LAPTOP", ["a", "b"]);
    await fitDesktops(none, backend, (message) => logs.push(message));
    expect(counts()).toEqual([1]);
  });

  it("does nothing on a backend that can't add or remove desktops", async () => {
    backend.addScreen("LAPTOP", ["a", "b", "c"]);
    backend.addScreen("DESK", ["d"]);
    Object.assign(backend, { fitSpaces: undefined });
    await fit();
    expect(counts()).toEqual([3, 1]);
  });

  it("does nothing if no profile matches", async () => {
    backend.addScreen("LAPTOP", ["a", "b", "c"]);
    await fit();
    expect(counts()).toEqual([3]);
    expect(logs).toEqual([]);
  });

  it("logs failures", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b", "c", "d", "e"]);
    backend.fitError = new Error("Nope");
    await fit();
    expect(logs).toEqual([
      "couldn't add desktops to laptop: Error: Nope",
      "couldn't remove desktops from desk: Error: Nope",
    ]);
  });
});
