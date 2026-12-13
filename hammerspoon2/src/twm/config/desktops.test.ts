import { beforeEach, describe, expect, it } from "vitest";

import { FakeBackend } from "../engine/fake-backend";
import { createMissingDesktops } from "./desktops";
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

function create(): Promise<void> {
  return createMissingDesktops(config, backend, (message) =>
    logs.push(message),
  );
}

const counts = () => backend.connected.map(({ desktops }) => desktops.length);

describe("createMissingDesktops", () => {
  it("adds desktops to each display that's missing some", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b"]);
    await create();
    expect(counts()).toEqual([2, 3]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("added desktops 2, 4, 5.");
    expect(logs[0]).toContain("desktops 3, 4, 5 are on");
  });

  it("names the last shortcut if a desktop is added before others", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b", "c", "d"]);
    await create();
    expect(logs[0]).toContain("added desktop 2.");
    expect(logs[0]).toContain("desktop 5 are on");
  });

  it("leaves displays that have enough, or extra", async () => {
    backend.addScreen("LAPTOP", ["a", "b", "c"]);
    backend.addScreen("DESK", ["d", "e", "f"]);
    backend.ensureError = new Error("Not to be called");
    await create();
    expect(counts()).toEqual([3, 3]);
    expect(logs).toEqual([]);
  });

  it("does nothing if no profile matches", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    await create();
    expect(counts()).toEqual([1]);
    expect(logs).toEqual([]);
  });

  it("logs failures", async () => {
    backend.addScreen("LAPTOP", ["a"]);
    backend.addScreen("DESK", ["b"]);
    backend.ensureError = new Error("Nope");
    await create();
    expect(logs).toEqual([
      "couldn't add desktops to laptop: Error: Nope",
      "couldn't add desktops to desk: Error: Nope",
    ]);
  });
});
