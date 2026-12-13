import { describe, expect, it } from "vitest";

import { defineConfig, grid, mainStack, space, stack } from "./helpers";

describe("config helpers", () => {
  it("builds a space from a layout and its claims", () => {
    expect(
      space(stack({ orientation: "vertical" }), [
        { app: "com.microsoft.VSCode" },
        { app: "com.google.Chrome", title: /localhost/ },
      ]),
    ).toEqual({
      layout: { layout: "stack", params: { orientation: "vertical" } },
      windows: [
        { app: "com.microsoft.VSCode" },
        { app: "com.google.Chrome", title: /localhost/ },
      ],
    });
  });

  it("gives a space with no windows an empty claim list", () => {
    expect(space(grid()).windows).toEqual([]);
  });

  it("keeps a given orientation", () => {
    expect(stack({ orientation: "vertical" }).params).toEqual({
      orientation: "vertical",
    });
  });

  it("fills in the default orientation", () => {
    expect(stack()).toEqual({
      layout: "stack",
      params: { orientation: "horizontal" },
    });
  });

  it("leaves grid columns unset unless given", () => {
    expect(grid()).toEqual({ layout: "grid", params: {} });
    expect(grid().params).not.toHaveProperty("columns");
    expect(grid({ columns: 3 })).toEqual({
      layout: "grid",
      params: { columns: 3 },
    });
  });

  it("fills in every main-stack default", () => {
    expect(mainStack()).toEqual({
      layout: "main-stack",
      params: {
        orientation: "horizontal",
        ratio: 0.5,
        mainPosition: "start",
        mainCount: 1,
      },
    });
  });

  it("keeps given main-stack params and defaults the rest", () => {
    expect(mainStack({ ratio: 2 / 3 }).params).toEqual({
      orientation: "horizontal",
      ratio: 2 / 3,
      mainPosition: "start",
      mainCount: 1,
    });
  });

  it("passes the config through defineConfig unchanged", () => {
    const input = {
      displays: { laptop: { uuid: "LAPTOP-UUID" } },
      profiles: [
        {
          name: "solo",
          screens: {
            laptop: {
              spaces: [space(grid())],
            },
          },
        },
      ],
    };

    expect(defineConfig(input)).toBe(input);
  });

  it("rejects a screen key that isn't a display alias", () => {
    defineConfig({
      displays: { laptop: { uuid: "LAPTOP-UUID" } },
      profiles: [
        {
          name: "desk",
          screens: {
            laptop: { spaces: [] },
            // @ts-expect-error -- "ultrawide" is not defined in displays
            ultrawide: { spaces: [] },
          },
        },
      ],
    });
  });
});
