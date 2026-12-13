// Every layout by kind.

import type { LayoutKind, LayoutParamsByKind } from "../types";
import { grid } from "./grid";
import type { Layout } from "./layout";
import { mainStack } from "./main-stack";
import { stack } from "./stack";

export const layouts: {
  [K in LayoutKind]: Layout<LayoutParamsByKind[K]>;
} = { stack, grid, "main-stack": mainStack };
