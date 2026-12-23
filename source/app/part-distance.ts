// How far the pointer is from a part as drawn, for hit testing: its line, pins and body, a transformer's windings and
// core, and the drawn body that labels keep off. Pure geometry in world units.
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import {
  BusLogicInputElm, CapacitorElm, ChipElm, type CircuitElm, ComparatorElm, CurrentElm, CustomCompositeElm, CustomTransformerElm, DCMotorElm,
  DelayBufferElm, GateElm, GraphicElm, InstructionDisplayElm, InverterElm, InvertingSchmittElm, LabeledNodeElm, NortonAmpElm, OpAmpElm,
  OpAmpRealElm, OptocouplerElm, OTAElm, RailElm, RoutedWireElm, SchmittElm, TappedTransformerElm, ThreePhaseMotorElm, TriodeElm, TriStateElm, VoltageElm,
  WattmeterElm, WireElm,
} from "../engine";
import { perp, unit } from "./geom";
import { partBox } from "./model";
import { isTransformer, type TransformerPart, windingLoops, windingPoints } from "./transformer-geometry";

// the drawn body's margins and reaches, in grid units
const BODY_MARGIN = 4; // around a drawn outline, past its terminals
const BUFFER_REACH = 18; // a buffer or Schmitt triangle past its leads
const GATE_MARGIN = 12; // a gate's outline past its terminals
const PINS_MARGIN = 6; // any other part with three or more terminals
const AMP_INPUT_MIN = 8; // the least an amplifier's inputs reach across it
const TRIODE_RADIUS = 20; // the glass envelope around point2
const DC_MOTOR_RADIUS = 22;
const THREE_PHASE_MOTOR_RADIUS = 41;

/** The box around a part's terminals. */
function postsBox(ce: CircuitElm): { x: number; y: number; width: number; height: number } {
  if (!ce.getPostCount()) return partBox(ce);
  const ps = Array.from({ length: ce.getPostCount() }, (_, i) => ce.getPost(i));
  const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The drawn body of a part, for keeping labels off it and taking the pointer. Null for inline parts and wires. */
export function bodyBox(ce: CircuitElm): { x: number; y: number; w: number; h: number } | null {
  const chip = ce instanceof CustomCompositeElm ? ce.chip : ce instanceof ChipElm ? ce : null;
  if (chip) {
    const top = Math.min(chip.rect.y, ...chip.pins.map((p) => p.post.y - 4));
    const bottom = Math.max(chip.rect.y + chip.rect.h, ...chip.pins.map((p) => p.post.y + 4));
    return { x: chip.rect.x, y: top, w: chip.rect.w, h: bottom - top };
  }
  // the drawn body and the terminals around it (labels shouldn't sit on a lead either)
  const withPosts = (x0: number, y0: number, x1: number, y1: number) => {
    const p = postsBox(ce);
    x0 = Math.min(x0, p.x) - BODY_MARGIN;
    y0 = Math.min(y0, p.y) - BODY_MARGIN;
    x1 = Math.max(x1, p.x + p.width) + BODY_MARGIN;
    y1 = Math.max(y1, p.y + p.height) + BODY_MARGIN;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  if (ce instanceof WattmeterElm && ce.rect.length === 4) {
    const xs = ce.rect.map((p) => p.x), ys = ce.rect.map((p) => p.y);
    return withPosts(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }
  if (ce instanceof OpAmpElm || ce instanceof OpAmpRealElm || ce instanceof ComparatorElm || ce instanceof OTAElm || ce instanceof NortonAmpElm) {
    // the triangle reaches about twice as far across the part as its inputs do
    const u = unit(ce.point1, ce.point2);
    let inputs = AMP_INPUT_MIN;
    for (let i = 0; i < ce.getPostCount(); i++) {
      const p = ce.getPost(i), dx = p.x - ce.point1.x, dy = p.y - ce.point1.y;
      if (dx * u.x + dy * u.y < ce.dn / 2) inputs = Math.max(inputs, Math.abs(dx * u.y - dy * u.x));
    }
    const corners = [...perp(ce.point1, ce.point2, 0, inputs * 2), ...perp(ce.point1, ce.point2, 1, inputs * 2)];
    const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y);
    return withPosts(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }
  if (ce instanceof OptocouplerElm) {
    const r = ce.rect, a = ce.symbolPoint(r.x, r.y), b = ce.symbolPoint(r.x + r.w, r.y + r.h);
    return withPosts(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
  }
  if (ce instanceof TriodeElm) {
    // the glass envelope reaches past the terminals
    const c = ce.point2;
    return withPosts(c.x - TRIODE_RADIUS, c.y - TRIODE_RADIUS, c.x + TRIODE_RADIUS, c.y + TRIODE_RADIUS);
  }
  if (ce instanceof DCMotorElm || ce instanceof ThreePhaseMotorElm) {
    const radius = ce instanceof DCMotorElm ? DC_MOTOR_RADIUS : THREE_PHASE_MOTOR_RADIUS, c = ce.motorCenter;
    return withPosts(c.x - radius, c.y - radius, c.x + radius, c.y + radius);
  }
  const buffer = ce instanceof SchmittElm || ce instanceof InvertingSchmittElm || ce instanceof InverterElm || ce instanceof TriStateElm || ce instanceof DelayBufferElm;
  if (buffer && ce.lead1 && ce.lead2) {
    const x0 = Math.min(ce.lead1.x, ce.lead2.x), y0 = Math.min(ce.lead1.y, ce.lead2.y);
    const x1 = Math.max(ce.lead1.x, ce.lead2.x), y1 = Math.max(ce.lead1.y, ce.lead2.y);
    return { x: x0 - BUFFER_REACH, y: y0 - BUFFER_REACH, w: x1 - x0 + 2 * BUFFER_REACH, h: y1 - y0 + 2 * BUFFER_REACH };
  }
  if (ce instanceof WireElm || ce instanceof LabeledNodeElm || ce instanceof BusLogicInputElm || ce instanceof InstructionDisplayElm || ce instanceof GraphicElm) return null;
  if (ce.getPostCount() <= 2) return null;
  // the terminals, not the drag end: parts like the optocoupler don't depend on where it was
  const b = postsBox(ce);
  const m = ce instanceof GateElm ? GATE_MARGIN : PINS_MARGIN;
  return { x: b.x - m, y: b.y - m, w: b.width + 2 * m, h: b.height + 2 * m };
}

/** How far a point is from a part as drawn: its line, pins and body (a transformer by its windings and core). */
export function distanceToElement(px: number, py: number, ce: CircuitElm): number {
  if (isTransformer(ce)) return distanceToTransformer(px, py, ce);
  // a routed wire by the route it draws, not the straight line between its ends
  if (ce instanceof RoutedWireElm && ce.routePoints && ce.routePoints.length >= 2) {
    const route = ce.routePoints;
    let d = Infinity;
    for (let i = 1; i < route.length; i++) d = Math.min(d, distanceToSegment(px, py, route[i - 1], route[i]));
    return d;
  }
  let distance = distanceToSegment(px, py, ce.point1, ce.point2);
  if (ce.getPostCount() > 2) {
    for (let i = 0; i < ce.getPostCount(); i++)
      distance = Math.min(distance, Math.hypot(px - ce.getPost(i).x, py - ce.getPost(i).y));
  }
  if (ce instanceof WireElm) return distance;
  // the whole drawn body takes the pointer, not only its centre line
  const body = bodyBox(ce);
  if (body) distance = Math.min(distance, distanceToBox(px, py, { x: body.x, y: body.y, width: body.w, height: body.h }));
  else if (ce.getPostCount() === 2 && ce.lead1 && ce.lead2)
    distance = Math.min(distance, Math.max(0, distanceToSegment(px, py, ce.lead1, ce.lead2) - bodyHalfWidth(ce)));
  return distance;
}

/** How far an inline part's body reaches either side of its line, in grid units. */
function bodyHalfWidth(ce: CircuitElm): number {
  if (ce instanceof RailElm) return 0;
  if (ce instanceof VoltageElm) return 16;
  if (ce instanceof CurrentElm || ce instanceof CapacitorElm) return 12;
  return 8;
}

/** How far a point is from a transformer's leads, windings and core. */
function distanceToTransformer(px: number, py: number, ce: TransformerPart): number {
  const drawn = windingPoints(ce);
  let distance = Infinity;
  for (let i = 0; i < Math.min(ce.getPostCount(), drawn.length); i++)
    distance = Math.min(distance, distanceToSegment(px, py, ce.getPost(i), drawn[i]));
  const coils = ce instanceof CustomTransformerElm
    ? Array.from({ length: ce.coilCount }, (_, i) => [ce.coilNodes[i], ce.coilNodes[i] + 1])
    : ce instanceof TappedTransformerElm ? [[0, 1], [2, 3], [3, 4]] : [[0, 2], [1, 3]];
  for (const [a, b] of coils)
    if (drawn[a] && drawn[b]) distance = Math.min(distance, distanceToCoil(px, py, drawn[a], drawn[b], ce.ptCore));
  const core = ce.ptCore;
  const corePairs = ce instanceof TappedTransformerElm ? [[0, 1], [2, 3]] : [[0, 2], [1, 3]];
  for (const [a, b] of corePairs)
    if (core[a] && core[b]) distance = Math.min(distance, distanceToSegment(px, py, core[a], core[b]));
  return distance;
}

/** How far a point is from a winding's loops between a and b, on the side away from the core. */
function distanceToCoil(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }, core: { x: number; y: number }[]): number {
  if (!core.length) return distanceToSegment(px, py, a, b);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0) return Math.hypot(px - a.x, py - a.y);
  const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
  const x = (px - a.x) * ux + (py - a.y) * uy;
  const y = -(px - a.x) * uy + (py - a.y) * ux;
  const coreY = core.reduce((sum, p) => sum + (-(p.x - a.x) * uy + (p.y - a.y) * ux), 0) / core.length;
  const loops = windingLoops(a, b), radius = length / (2 * loops);
  let distance = Infinity;
  for (let i = 0; i < loops; i++) {
    const centerX = (length * (i + 0.5)) / loops;
    const d = y * coreY >= 0
      ? Math.abs(Math.hypot(x - centerX, y) - radius)
      : Math.min(Math.hypot(x - (centerX - radius), y), Math.hypot(x - (centerX + radius), y));
    distance = Math.min(distance, d);
  }
  return distance;
}

/** How far a point is from the segment a–b. */
function distanceToSegment(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const ax = a.x, ay = a.y;
  const dx = b.x - ax, dy = b.y - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** How far a point is from a box (0 inside it). */
export function distanceToBox(px: number, py: number, b: { x: number; y: number; width: number; height: number }): number {
  const dx = Math.max(b.x - px, 0, px - (b.x + b.width));
  const dy = Math.max(b.y - py, 0, py - (b.y + b.height));
  return Math.hypot(dx, dy);
}
