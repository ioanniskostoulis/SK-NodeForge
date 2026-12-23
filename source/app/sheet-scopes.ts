// Licensed under the GNU General Public License v2 or later. See LICENSE.
// Scopes on the schematic: over each scope's box lies a scope pane of the shell's holding that one scope, with the same
// tile as in the Scopes pane, so its graph, header switches, cursors and navigation are the same. The pane follows the
// box as the sheet moves and zooms. A press or a wheel the scope has no use for (its title, its edge) goes to the sheet,
// which selects and moves the scope as any other part.
import { createScopePane, type ScopePane, type ScopeTile } from "forge-shell/app/scope-pane";
import type { MenuEntry } from "forge-shell/app/context-menu";
import type { Viewport } from "forge-shell/app/viewport";
import type { ScopeElm } from "../engine";
import type { SimulationModel } from "./model";
import type { ScopeRuntime } from "./scope-runtime";

export interface SheetScopeHost {
  tile(scope: ScopeRuntime): ScopeTile;
  /** A press or a wheel that is the sheet's. */
  press(e: PointerEvent): void;
  wheel(e: WheelEvent): void;
  /** The scope's right-click menu. */
  menu(elm: ScopeElm, scope: ScopeRuntime): MenuEntry[];
}

export interface SheetScopes {
  /** Lay the panes over the model's sheet scopes and draw them; not `live` (a part is being placed), presses go through. */
  draw(model: SimulationModel, vp: Viewport, live: boolean): void;
}

/** How far inside its box a scope's pane lies, in px: the box's outline and handles stay in view around it. */
const INSET = 3;
/** A smaller box shows its outline alone, in px. */
const MIN_WIDTH = 16, MIN_HEIGHT = 12;

/** The part of a scope's box its pane covers, in px of the sheet; null when the box is too small to show a graph. */
export function paneBox(elm: { x: number; y: number; x2: number; y2: number }, vp: { scale: number; ox: number; oy: number }): { x: number; y: number; w: number; h: number } | null {
  const w = Math.abs(elm.x2 - elm.x) * vp.scale - 2 * INSET, h = Math.abs(elm.y2 - elm.y) * vp.scale - 2 * INSET;
  if (w < MIN_WIDTH || h < MIN_HEIGHT) return null;
  return { x: Math.min(elm.x, elm.x2) * vp.scale + vp.ox + INSET, y: Math.min(elm.y, elm.y2) * vp.scale + vp.oy + INSET, w, h };
}

interface Slot {
  element: HTMLDivElement;
  pane: ScopePane;
  shown: { elm: ScopeElm; scope: ScopeRuntime } | null;
}

export function createSheetScopes(sheet: HTMLElement, host: SheetScopeHost): SheetScopes {
  const layer = document.createElement("div");
  layer.className = "sheet-scopes";
  sheet.append(layer);
  /** One per scope shown, kept for the next when a scope goes (the shell's pane listens to the page for good). */
  const slots: Slot[] = [];

  const addSlot = (): Slot => {
    const element = document.createElement("div");
    element.className = "sheet-scope";
    layer.append(element);
    const slot: Slot = { element, pane: null!, shown: null };
    slot.pane = createScopePane(element, {
      tiles: () => slot.shown ? [host.tile(slot.shown.scope)] : [],
      onContextMenu: () => slot.shown ? host.menu(slot.shown.elm, slot.shown.scope) : [],
    });
    const { canvas } = slot.pane;
    // the shell's pane shows the arrow over a header switch; noted as the pointer moves, since a press clears it
    let onSwitch = false;
    element.addEventListener("pointermove", (e) => { if (!e.buttons) onSwitch = canvas.style.cursor === "default"; });
    // a press the pane uses is captured by it (the plot, an axis, a cursor, the trigger)
    element.addEventListener("pointerdown", (e) => { if (e.button !== 2 && !onSwitch && !canvas.hasPointerCapture(e.pointerId)) host.press(e); });
    element.addEventListener("wheel", (e) => { if (!e.defaultPrevented) host.wheel(e); }, { passive: false });
    slots.push(slot);
    return slot;
  };

  const hide = (slot: Slot) => {
    if (!slot.shown) return;
    slot.shown = null;
    slot.element.hidden = true;
    // a hidden pane is not told that the pointer left it, and would keep taking Space
    slot.pane.canvas.dispatchEvent(new PointerEvent("pointerleave"));
  };

  return {
    draw(model, vp, live) {
      layer.classList.toggle("inert", !live);
      let used = 0;
      for (const [elm, scope] of model.sheetScopes) {
        const box = paneBox(elm, vp);
        if (!box) continue;
        const slot = slots[used++] ?? addSlot();
        slot.shown = { elm, scope };
        slot.element.hidden = false;
        for (const [name, value] of [["--x", box.x], ["--y", box.y], ["--w", box.w], ["--h", box.h]] as const) slot.element.style.setProperty(name, `${value}px`);
        slot.pane.redraw();
      }
      for (const slot of slots.slice(used)) hide(slot);
    },
  };
}
