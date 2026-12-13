import { describe, expect, it } from "vitest";

import { draggedEdges, startedInside } from "./drag";

// Edges at x = 100 and 500, and y = 200 and 500.
const before = { x: 100, y: 200, w: 400, h: 300 };

describe("draggedEdges", () => {
  it("finds a dragged left edge", () => {
    const drag = { from: { x: 98, y: 350 }, to: { x: 68, y: 350 } };
    const after = { x: 70, y: 200, w: 430, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "left", delta: -30 },
    ]);
  });

  it("finds a dragged right edge", () => {
    const drag = { from: { x: 502, y: 350 }, to: { x: 552, y: 350 } };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "right", delta: 50 },
    ]);
  });

  it("finds a dragged top edge", () => {
    const drag = { from: { x: 300, y: 199 }, to: { x: 300, y: 239 } };
    const after = { x: 100, y: 240, w: 400, h: 260 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "up", delta: 40 },
    ]);
  });

  it("finds a dragged bottom edge", () => {
    const drag = { from: { x: 300, y: 501 }, to: { x: 300, y: 441 } };
    const after = { x: 100, y: 200, w: 400, h: 240 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "down", delta: -60 },
    ]);
  });

  it("finds both edges of a dragged corner", () => {
    const drag = { from: { x: 500, y: 500 }, to: { x: 550, y: 470 } };
    const after = { x: 100, y: 200, w: 450, h: 270 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "right", delta: 50 },
      { edge: "down", delta: -30 },
    ]);
  });

  it("leaves out an edge near the mouse that stayed put", () => {
    const drag = { from: { x: 500, y: 495 }, to: { x: 550, y: 495 } };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "right", delta: 50 },
    ]);
  });

  it("leaves out an edge far from the mouse that moved", () => {
    // Holding Option resizes both sides at once.
    const drag = { from: { x: 500, y: 350 }, to: { x: 550, y: 350 } };
    const after = { x: 50, y: 200, w: 500, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([
      { edge: "right", delta: 50 },
    ]);
  });

  it("ignores a move, even one that started near an edge", () => {
    const drag = { from: { x: 105, y: 205 }, to: { x: 155, y: 265 } };
    const after = { x: 150, y: 260, w: 400, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([]);
  });

  it("ignores a click without a drag", () => {
    const point = { x: 500, y: 350 };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(
      draggedEdges({ from: point, to: point }, before, after, before),
    ).toEqual([]);
  });

  it("ignores a resize that started away from the edges", () => {
    // Such as dragging the title bar to the edge of the screen.
    const drag = { from: { x: 300, y: 210 }, to: { x: 0, y: 400 } };
    const after = { x: 0, y: 25, w: 720, h: 875 };
    expect(draggedEdges(drag, before, after, before)).toEqual([]);
  });

  it("ignores a drag on an edge's line but past its end", () => {
    const drag = { from: { x: 500, y: 600 }, to: { x: 550, y: 600 } };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([]);
  });

  it.each([
    [480, true],
    [520, true],
    [479, false],
    [521, false],
  ])("only counts a drag from within 20 pt (x = %i: %s)", (x, counts) => {
    const drag = { from: { x, y: 350 }, to: { x: x + 50, y: 350 } };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toHaveLength(
      counts ? 1 : 0,
    );
  });

  it.each([
    [180, true],
    [205, true],
    [179, false],
    [206, false],
  ])("counts less of the inside of the top edge (y = %i: %s)", (y, counts) => {
    const drag = { from: { x: 300, y }, to: { x: 300, y: y + 40 } };
    const after = { x: 100, y: 240, w: 400, h: 260 };
    expect(draggedEdges(drag, before, after, before)).toHaveLength(
      counts ? 1 : 0,
    );
  });

  it("ignores a change within the tolerance", () => {
    const drag = { from: { x: 500, y: 350 }, to: { x: 501, y: 350 } };
    const after = { x: 100, y: 200, w: 401, h: 300 };
    expect(draggedEdges(drag, before, after, before)).toEqual([]);
  });

  it("measures from the slot if the window didn't fill it", () => {
    // It refuses to be narrower than 400.
    const slot = { x: 100, y: 200, w: 250, h: 300 };
    const drag = { from: { x: 500, y: 350 }, to: { x: 550, y: 350 } };
    const after = { x: 100, y: 200, w: 450, h: 300 };
    expect(draggedEdges(drag, before, after, slot)).toEqual([
      { edge: "right", delta: 200 },
    ]);
  });

  it("ignores an edge that's out of its slot but wasn't dragged", () => {
    const slot = { x: 100, y: 200, w: 250, h: 300 };
    const drag = { from: { x: 500, y: 350 }, to: { x: 550, y: 350 } };
    expect(draggedEdges(drag, before, before, slot)).toEqual([]);
  });
});

describe("startedInside", () => {
  it("goes by where a drag started", () => {
    const inside = { x: 300, y: 350 };
    const outside = { x: 600, y: 350 };
    expect(startedInside({ from: inside, to: outside }, before)).toBe(true);
    expect(startedInside({ from: outside, to: inside }, before)).toBe(false);
  });

  it("ignores a click without a drag", () => {
    const point = { x: 300, y: 350 };
    expect(startedInside({ from: point, to: point }, before)).toBe(false);
  });
});
