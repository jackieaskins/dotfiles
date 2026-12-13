// Helpers that build the config's parts: the loader (`from-json.ts`) uses
// them, and tests write configs with them. They return plain data. Layout
// constructors fill in defaults for the params they take, so the stored
// config is complete; validation belongs to the loader.

import type { LayoutParamsByKind } from "../engine/types";
import type {
  LayoutConfig,
  LayoutConfigOf,
  SpaceConfig,
  TwmConfig,
  WindowMatcher,
} from "./schema";

/** Types the config. Display aliases come from `displays`. */
export function defineConfig<const D extends string>(
  config: TwmConfig<D>,
): TwmConfig<D> {
  return config;
}

/** A space with its initial layout and its claims, in rank order. */
export function space(
  layout: LayoutConfig,
  windows: WindowMatcher[] = [],
): SpaceConfig {
  return { layout, windows };
}

// ------------------------------------------------------------------ //
//                              Layouts                               //
// ------------------------------------------------------------------ //

/** Every window in one accordion along `orientation`. */
export function stack({
  orientation = "horizontal",
}: Partial<LayoutParamsByKind["stack"]> = {}): LayoutConfigOf<"stack"> {
  return { layout: "stack", params: { orientation } };
}

/** Rows of cells filled in list order; `columns` defaults to ⌈√n⌉. */
export function grid({
  columns,
}: LayoutParamsByKind["grid"] = {}): LayoutConfigOf<"grid"> {
  return { layout: "grid", params: columns === undefined ? {} : { columns } };
}

/**
 * The first `mainCount` windows share the main area, which takes `ratio` of the
 * main axis. It's on the left for horizontal and at the top for vertical, or
 * the opposite if `mainPosition` is "end". The rest are stacked along the cross
 * axis in the side area.
 */
export function mainStack({
  orientation = "horizontal",
  mainPosition = "start",
  ratio = 0.5,
  mainCount = 1,
}: Partial<
  LayoutParamsByKind["main-stack"]
> = {}): LayoutConfigOf<"main-stack"> {
  return {
    layout: "main-stack",
    params: { orientation, mainPosition, ratio, mainCount },
  };
}
