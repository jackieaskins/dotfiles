// Works out what the user did to a window with the mouse.

import { FRAME_TOLERANCE } from "./geometry";
import type { Direction, Rect } from "./types";

/** How near an edge, in points, the mouse has to start to drag it. */
const GRAB_DISTANCE = 20;

/**
 * The same, for the top edge from inside the window. It's less because the
 * title bar is there, and dragging that can resize the window too: at the edge
 * of the screen, macOS tiles it.
 */
const TITLE_BAR_GRAB_DISTANCE = 5;

const EDGES: Direction[] = ["left", "right", "up", "down"];

/** A point on the screen. */
export interface Point {
  x: number;
  y: number;
}

/** Where the mouse button went down and came up. */
export interface MouseDrag {
  from: Point;
  to: Point;
}

export interface DraggedEdge {
  edge: Direction;
  /** In screen coordinates: positive is right or down, whichever edge it is. */
  delta: number;
}

/**
 * The edges of a window that the user dragged, ready for `resizeWindow`: two
 * for a corner, and none if the window was only moved, or was resized by
 * something other than dragging.
 *
 * `before` is where the window was before the drag, `after` is where it is
 * now, and `slot` is where the layout wants it. Each `delta` is from the slot,
 * so that the slot's edge ends up where the window's was dropped, even if the
 * window didn't fill its slot.
 */
export function draggedEdges(
  { from, to }: MouseDrag,
  before: Rect,
  after: Rect,
  slot: Rect,
): DraggedEdge[] {
  if (from.x === to.x && from.y === to.y) return [];

  return EDGES.filter(
    (edge) =>
      isNearEdge(from, before, edge) &&
      differs(edgePosition(before, edge), edgePosition(after, edge)) &&
      // Otherwise it moved along with the opposite edge.
      differs(lengthAcross(before, edge), lengthAcross(after, edge)),
  ).map((edge) => ({
    edge,
    delta: edgePosition(after, edge) - edgePosition(slot, edge),
  }));
}

/** Whether a drag, and not just a click, started inside a window. */
export function startedInside(
  { from, to }: MouseDrag,
  { x, y, w, h }: Rect,
): boolean {
  if (from.x === to.x && from.y === to.y) return false;
  return from.x >= x && from.x < x + w && from.y >= y && from.y < y + h;
}

function differs(a: number, b: number): boolean {
  return Math.abs(a - b) > FRAME_TOLERANCE;
}

function isHorizontal(edge: Direction): boolean {
  return edge === "left" || edge === "right";
}

/** An edge's x if it's the left or right one, or its y otherwise. */
function edgePosition({ x, y, w, h }: Rect, edge: Direction): number {
  switch (edge) {
    case "left":
      return x;
    case "right":
      return x + w;
    case "up":
      return y;
    case "down":
      return y + h;
  }
}

/** The distance from an edge to the opposite one. */
function lengthAcross({ w, h }: Rect, edge: Direction): number {
  return isHorizontal(edge) ? w : h;
}

/** Whether a point is near an edge itself, not just the line it's on. */
function isNearEdge(point: Point, rect: Rect, edge: Direction): boolean {
  const position = edgePosition(rect, edge);
  const [across, along, start, length] = isHorizontal(edge)
    ? [point.x, point.y, rect.y, rect.h]
    : [point.y, point.x, rect.x, rect.w];
  const maxPast = edge === "up" ? TITLE_BAR_GRAB_DISTANCE : GRAB_DISTANCE;
  return (
    across >= position - GRAB_DISTANCE &&
    across <= position + maxPast &&
    along >= start - GRAB_DISTANCE &&
    along <= start + length + GRAB_DISTANCE
  );
}
