// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { portedClassNames } from "../engine";
import { menuCommand } from "./commands";
import { actionIcons, iecPartIcons, partGroups, type PartTool } from "./icons";
import type { DrawItem } from "./library";
import type { MenuState } from "./menus";
import { PALETTE_GROUPS, paletteParts, type PalettePart } from "./part-palette";
import { settings } from "./settings";
import type { FlyoutTool } from "forge-shell/app/tool-flyout";
import type { Toolbar, ToolbarEntry, WorkspaceTools } from "forge-shell/app/toolbar";
import { modeLabel } from "forge-shell/app/tool-modes";

export interface ToolStripParts {
  /** For createApp's `toolbar` hook. */
  toolbar: { groups: ToolbarEntry[][]; workspaceTools: WorkspaceTools; onToolChange(id: string | null): void };
  /** Reflect the active tab on the frame's toolbar: enabled actions, the tool in use, the mode label, the symbol style. */
  update(toolbar: Toolbar, state: MenuState, toolName: string | null): void;
}

/** The shell's default tool ids, as the standard actions NodeForge runs for them. */
/** The frame hands the app run hook the raw ids of these tools (zoom ones arrive as view.* actions); the run hook translates them. */
export const TOOL_ACTIONS: Record<string, string> = {
  undo: "edit.undo", redo: "edit.redo", cut: "edit.cut", copy: "edit.copy", paste: "edit.paste",
  zoomIn: "view.zoomIn", zoomOut: "view.zoomOut", fit: "view.fit",
  pointer: "draw.select", duplicate: "edit.duplicate", delete: "edit.delete",
};

/** The toolbar's parts: Rotate and the part palette after the shell's default groups, and an updater for the frame's toolbar. */
export function toolStripParts(draw: DrawItem[], run: (id: string) => void): ToolStripParts {
  const toolClasses = new Map<string, string>();
  const basicTools = new Map(partGroups.flat().map((t) => [t.id, t] as const));
  const palette = paletteParts(draw);
  const parts = new Map(palette.map((part) => [part.className, part]));
  const iconFor = (part: PalettePart): string => {
    const tool = part.icon;
    if (tool) return settings.symbolStyle === "iec" && tool.id in iecPartIcons
      ? iecPartIcons[tool.id as keyof typeof iecPartIcons] : tool.icon;
    return "";
  };
  const widthOf = (icon: string): number | null => {
    const width = Number(/^<svg[^>]*\swidth="(\d+)"/.exec(icon)?.[1]);
    return width && width !== 16 ? width : null;
  };
  // a letter key: lower case is the bare key, upper case is Shift with it
  const partKey = (key?: string): string | null => (key ? (/^[A-Z]$/.test(key) ? `Shift+${key}` : key) : null);
  const partTool = (t: PartTool): FlyoutTool => {
    const ported = t.classes.some((c) => portedClassNames.has(c));
    const id = `tool:${t.classes[0]}`;
    toolClasses.set(id, t.classes[0]);
    const icon = iconFor(parts.get(t.classes[0])!);
    return { id, icon, iconWidth: widthOf(icon), label: t.name, shortcut: partKey(t.shortcut), disabled: !ported, use: "mode", active: false };
  };
  const rotate = menuCommand("edit.rotate-cw");
  const rotateTool: ToolbarEntry = { type: "tool", id: "edit.rotate-cw", icon: actionIcons.rotate, iconWidth: null, label: rotate.label, shortcut: rotate.key ?? rotate.hint ?? null, disabled: true, use: "action", active: false };
  // Keep the five basic parts visible; each remaining family opens a compact picker.
  const basic: ToolbarEntry[] = BASIC_PARTS.map((id) => ({ type: "tool", ...partTool(basicTools.get(id)!) }));
  const families = PALETTE_GROUPS.map(({ name, classes }) => {
    const members = classes.map((className) => parts.get(className));
    if (members.some((part) => !part?.icon)) throw new Error(`Missing toolbar part or icon in ${name}`);
    const available = members as PalettePart[];
    for (const t of available) toolClasses.set(`tool:${t.className}`, t.className);
    const tools = (): FlyoutTool[] => available.map((part) => {
      const icon = iconFor(part);
      return { id: `tool:${part.className}`, icon, iconWidth: widthOf(icon), label: part.name, shortcut: partKey(part.icon?.shortcut), disabled: !part.available, use: "mode", active: false };
    });
    return { id: `flyout:${name}`, name, tools };
  });
  const toolbar: ToolStripParts["toolbar"] = {
    onToolChange: (id) => { if (id === null || id === "pointer") run("draw.select"); },
    workspaceTools: { crop: false, duplicate: true, delete: true },
    groups: [[rotateTool], basic, families.map((f) => ({ type: "group", id: f.id, label: f.name, tools: f.tools() }))],
  };

  let shownStyle = settings.symbolStyle;
  return {
    toolbar,
    update(toolbar, state, toolName) {
      if (shownStyle !== settings.symbolStyle) {
        for (const f of families) toolbar.setFamilyTools(f.id, f.tools());
        shownStyle = settings.symbolStyle;
      }
      toolbar.setEnabled("undo", state.canUndo);
      toolbar.setEnabled("redo", state.canRedo);
      for (const id of ["cut", "copy", "duplicate", "edit.rotate-cw", "delete"]) toolbar.setEnabled(id, state.hasSelection);
      const current = state.tool ? `tool:${state.tool}` : "pointer";
      // a part placed from the Draw menu that has no tile on the toolbar (Routed wire): no tile stays marked
      if (current !== "pointer" && !toolClasses.has(current)) {
        if (toolbar.active && toolbar.active !== "pointer") toolbar.setActive(toolbar.active, false);
      } else if (toolbar.active !== current) toolbar.setActive(current, true);
      toolbar.setMode(state.tool ? modeLabel("Place", toolName ?? state.tool) : "Select");
    },
  };
}

const BASIC_PARTS = ["wire", "resistor", "capacitor", "inductor", "ground"];
