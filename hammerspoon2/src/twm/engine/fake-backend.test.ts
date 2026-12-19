import { beforeEach, describe, expect, it } from "vitest";

import { FakeBackend } from "./fake-backend";

let backend: FakeBackend;

beforeEach(() => {
  backend = new FakeBackend();
  backend.addScreen("LAPTOP", ["a", "b"]);
  backend.addScreen("DESK", ["c"], { showing: null });
});

describe("FakeBackend", () => {
  it("numbers desktops across screens", () => {
    const frame = { x: 0, y: 0, w: 1000, h: 800 };
    expect(backend.screens()).toEqual([
      {
        uuid: "LAPTOP",
        name: "LAPTOP display",
        frame,
        fullFrame: frame,
        desktops: [
          { ref: "a", number: 1 },
          { ref: "b", number: 2 },
        ],
        showing: "a",
      },
      {
        uuid: "DESK",
        name: "DESK display",
        frame,
        fullFrame: frame,
        desktops: [{ ref: "c", number: 3 }],
        showing: null,
      },
    ]);
  });

  it("adds missing desktops, which renumbers later ones", async () => {
    await backend.fitSpaces("LAPTOP", 4);
    const [laptop, desk] = backend.screens();
    expect(laptop.desktops.map(({ ref }) => ref)).toEqual([
      "a",
      "b",
      "LAPTOP-3",
      "LAPTOP-4",
    ]);
    expect(desk.desktops).toEqual([{ ref: "c", number: 5 }]);
  });

  it("removes the last desktops, moving their windows to the last one kept", async () => {
    backend.connected[0].showing = "b";
    backend.putWindow(1, "b");
    backend.putWindow(2, "a", "b");
    await backend.fitSpaces("LAPTOP", 1);
    const [laptop, desk] = backend.screens();
    expect(laptop.desktops).toEqual([{ ref: "a", number: 1 }]);
    expect(laptop.showing).toBe("a");
    expect(desk.desktops).toEqual([{ ref: "c", number: 2 }]);
    expect(backend.desktopsOfWindow(1)).toEqual(["a"]);
    expect(backend.desktopsOfWindow(2)).toEqual(["a"]);
  });

  it("keeps at least one desktop", async () => {
    await backend.fitSpaces("LAPTOP", 0);
    expect(backend.screens()[0].desktops).toHaveLength(1);
  });

  it("can fail to fit desktops", async () => {
    await expect(backend.fitSpaces("OTHER", 1)).rejects.toThrow("OTHER");
    backend.fitError = new Error("Nope");
    await expect(backend.fitSpaces("LAPTOP", 3)).rejects.toThrow("Nope");
    expect(backend.screens()[0].desktops).toHaveLength(2);
  });

  it("reports which desktops a window is on", () => {
    backend.putWindow(1, "a", "b");
    expect(backend.desktopsOfWindow(1)).toEqual(["a", "b"]);
    expect(backend.desktopsOfWindow(2)).toEqual([]);

    backend.removeWindow(1);
    expect(backend.desktopsOfWindow(1)).toEqual([]);
  });

  it("only moves a window once the move is finished", async () => {
    backend.putWindow(1, "a");
    const move = backend.moveWindow(1, "c");
    expect(backend.moves).toEqual([{ id: 1, to: "c" }]);
    expect(backend.desktopsOfWindow(1)).toEqual(["a"]);

    backend.finishMove(1);
    await move;
    expect(backend.desktopsOfWindow(1)).toEqual(["c"]);
  });

  it("finishes a window's moves in order", async () => {
    backend.putWindow(1, "a");
    const first = backend.moveWindow(1, "b");
    const second = backend.moveWindow(1, "c");
    backend.finishMove(1);
    await first;
    expect(backend.desktopsOfWindow(1)).toEqual(["b"]);
    backend.finishMove(1);
    await second;
    expect(backend.desktopsOfWindow(1)).toEqual(["c"]);
  });

  it("leaves a window where it was if its move fails", async () => {
    backend.putWindow(1, "a");
    const move = backend.moveWindow(1, "b");
    backend.failMove(1);
    await expect(move).rejects.toThrow("Move failed");
    expect(backend.desktopsOfWindow(1)).toEqual(["a"]);
  });

  it("can't move a window that's gone, or to a space that's gone", async () => {
    backend.putWindow(1, "a");
    const toNowhere = backend.moveWindow(1, "z");
    backend.finishMove(1);
    await expect(toNowhere).rejects.toThrow("No space z");

    const closed = backend.moveWindow(1, "b");
    backend.removeWindow(1);
    backend.finishMove(1);
    await expect(closed).rejects.toThrow("No window 1");
  });

  it("moves windows to any desktop unless it's like native Spaces", () => {
    expect(backend.canMoveWindowTo("b")).toBe(true);
    backend.onlyToShowing = true;
    expect(backend.canMoveWindowTo("a")).toBe(true);
    expect(backend.canMoveWindowTo("b")).toBe(false);
  });

  it("shows the desktop a window is carried to once it's there", async () => {
    backend.putWindow(1, "a");
    const carried = backend.carryWindow(1, "b");
    expect(backend.carries).toEqual([{ id: 1, to: "b" }]);
    expect(backend.screens()[0].showing).toBe("a");
    backend.finishMove(1);
    await carried;
    expect(backend.desktopsOfWindow(1)).toEqual(["b"]);
    expect(backend.screens()[0].showing).toBe("b");
  });

  it("throws on finishing a move that wasn't started", () => {
    expect(() => {
      backend.finishMove(1);
    }).toThrow("isn't moving");
  });

  it("shows a desktop it activates on that desktop's screen", () => {
    backend.activate("c");
    expect(backend.screens().map(({ showing }) => showing)).toEqual(["a", "c"]);
    expect(backend.activations).toEqual(["c"]);
  });
});
