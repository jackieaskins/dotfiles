// An in-memory space backend, for tests.

import type { ScreenInfo, SpaceBackend, SpaceRef } from "./backend";

/** A screen whose desktops are numbered when it's read. */
export interface FakeScreen extends Omit<ScreenInfo, "desktops"> {
  desktops: SpaceRef[];
}

interface PendingMove {
  id: number;
  to: SpaceRef;
  resolve: () => void;
  reject: (reason: Error) => void;
  /** Whether it's a carry, which shows the desktop when it lands. */
  carried: boolean;
}

export class FakeBackend implements SpaceBackend {
  /** The connected screens. Tests can change them, as the user would. */
  connected: FakeScreen[] = [];
  focusedRef: SpaceRef | null = null;
  /** Every call to `moveWindow`, oldest first. */
  moves: { id: number; to: SpaceRef }[] = [];
  /** Every call to `carryWindow`, oldest first. */
  carries: { id: number; to: SpaceRef }[] = [];
  /**
   * If set, `moveWindow` only reaches showing desktops, as on native Spaces,
   * and others need `carryWindow`.
   */
  onlyToShowing = false;
  /** Every call to `activate`, oldest first. */
  activations: SpaceRef[] = [];
  /** If set, `fitSpaces` fails with it. */
  fitError: Error | null = null;
  private readonly windows = new Map<number, SpaceRef[]>();
  private pending: PendingMove[] = [];

  /**
   * Connects a screen, showing its first desktop unless `screen` says not. Its
   * full frame is its frame unless `screen` says not.
   */
  addScreen(
    uuid: string,
    desktops: SpaceRef[],
    screen: Partial<FakeScreen> = {},
  ): void {
    const frame = screen.frame ?? { x: 0, y: 0, w: 1000, h: 800 };
    this.connected.push({
      uuid,
      name: `${uuid} display`,
      frame,
      fullFrame: frame,
      desktops,
      showing: desktops.at(0) ?? null,
      ...screen,
    });
  }

  /** Puts a window on these desktops, as macOS or the user would. */
  putWindow(id: number, ...refs: SpaceRef[]): void {
    this.windows.set(id, refs);
  }

  /** Completes a window's oldest unfinished move. It fails if it has to. */
  finishMove(id: number): void {
    const move = this.takeMove(id);
    if (!this.windows.has(id)) {
      move.reject(new Error(`No window ${String(id)}`));
    } else if (!this.connected.some((s) => s.desktops.includes(move.to))) {
      move.reject(new Error(`No space ${move.to}`));
    } else {
      this.windows.set(id, [move.to]);
      if (move.carried) this.show(move.to);
      move.resolve();
    }
  }

  /** Fails a window's oldest unfinished move, leaving it where it was. */
  failMove(id: number): void {
    this.takeMove(id).reject(new Error("Move failed"));
  }

  /** Closes a window. Its unfinished moves stay unfinished. */
  removeWindow(id: number): void {
    this.windows.delete(id);
  }

  screens(): ScreenInfo[] {
    let number = 0;
    return this.connected.map(
      ({ uuid, name, frame, fullFrame, desktops, showing }) => ({
        uuid,
        name,
        frame: { ...frame },
        fullFrame: { ...fullFrame },
        desktops: desktops.map((ref) => ({ ref, number: ++number })),
        showing,
      }),
    );
  }

  focusedSpace(): SpaceRef | null {
    return this.focusedRef;
  }

  desktopsOfWindow(id: number): SpaceRef[] {
    return [...(this.windows.get(id) ?? [])];
  }

  /**
   * New desktops' refs are the screen's UUID and their position, from 1.
   * Removing the showing desktop shows the last one kept, and a removed
   * desktop's windows go there too.
   */
  fitSpaces(screenUuid: string, count: number): Promise<void> {
    const screen = this.connected.find(({ uuid }) => uuid === screenUuid);
    if (!screen) return Promise.reject(new Error(`No screen ${screenUuid}`));
    if (this.fitError) return Promise.reject(this.fitError);

    const wanted = Math.max(1, count);
    const { desktops } = screen;
    while (desktops.length < wanted) {
      desktops.push(`${screenUuid}-${String(desktops.length + 1)}`);
    }
    const removed = desktops.splice(wanted);
    const kept = desktops[wanted - 1];
    if (screen.showing !== null && removed.includes(screen.showing)) {
      screen.showing = kept;
    }
    for (const [id, refs] of this.windows) {
      if (!refs.some((ref) => removed.includes(ref))) continue;
      const left = refs.filter((ref) => !removed.includes(ref));
      this.windows.set(id, left.length > 0 ? left : [kept]);
    }
    return Promise.resolve();
  }

  /** The window stays where it is until `finishMove` or `failMove`. */
  moveWindow(id: number, to: SpaceRef): Promise<void> {
    this.moves.push({ id, to });
    return this.startMove(id, to, false);
  }

  canMoveWindowTo(ref: SpaceRef): boolean {
    return !this.onlyToShowing || this.connected.some((s) => s.showing === ref);
  }

  /**
   * As `moveWindow`, but `finishMove` also shows the desktop, as the switch
   * that carries it there would.
   */
  carryWindow(id: number, to: SpaceRef): Promise<void> {
    this.carries.push({ id, to });
    return this.startMove(id, to, true);
  }

  /** Shows the desktop straight away, as if the switch had landed. */
  activate(ref: SpaceRef): void {
    this.activations.push(ref);
    this.show(ref);
  }

  canPlaceWindowsOn(): boolean {
    return true;
  }

  private startMove(id: number, to: SpaceRef, carried: boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      this.pending.push({ id, to, resolve, reject, carried });
    });
  }

  private show(ref: SpaceRef): void {
    const screen = this.connected.find(({ desktops }) =>
      desktops.includes(ref),
    );
    if (screen) screen.showing = ref;
  }

  private takeMove(id: number): PendingMove {
    const move = this.pending.find((pending) => pending.id === id);
    if (!move) throw new Error(`Window ${String(id)} isn't moving`);
    this.pending = this.pending.filter((pending) => pending !== move);
    return move;
  }
}
