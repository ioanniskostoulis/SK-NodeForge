// The traces a scope plots: a part's quantity (ScopeTrace), an expression of parts' quantities typed in the terminal
// (ExprTrace) and trace math on the scope's other traces (MathTrace).
// Licensed under the GNU General Public License v2 or later. See LICENSE.

import type { CircuitElm } from "../engine";
import { type Ast, compileExpr, printExpr, refsOf, unitOf } from "./scope-expr";
import { type Quantity, quantityOf, readQuantity } from "./scope-quantities";

/** One scoped value: which element and what of it (its samples are in the scope's recording). */
export class ScopeTrace {
  constructor(readonly elm: CircuitElm, readonly value: number) {}

  get quantity(): Quantity {
    return quantityOf(this.elm, this.value);
  }

  get unit(): string {
    return this.quantity.unit;
  }

  /** Its value now. */
  read(): number {
    return readQuantity(this.elm, this.value);
  }
}

/**
 * A trace computed from an expression of parts' quantities (typed in the terminal): V(D1)*I(D1),
 * Vgs(M1) - 2… It reads its quantities each timestep. It isn't a CircuitJS plot: it saves as
 * NodeForge metadata, its quantities written by part number.
 */
export class ExprTrace extends ScopeTrace {
  private readonly fn: (values: ArrayLike<number>) => number;
  private readonly values: Float64Array;

  constructor(readonly ast: Ast, readonly refs: { elm: CircuitElm; quantity: Quantity }[]) {
    super(refs[0].elm, -2);
    this.fn = compileExpr(ast);
    this.values = new Float64Array(refs.length);
  }

  override get unit(): string {
    const refs = refsOf(this.ast);
    return unitOf(this.ast, (r) => this.refs[refs.findIndex((x) => x.label === r.label && x.part === r.part)].quantity.unit);
  }

  override read(): number {
    for (let k = 0; k < this.refs.length; k++) this.values[k] = readQuantity(this.refs[k].elm, this.refs[k].quantity.value);
    return this.fn(this.values);
  }

  /** The expression with each quantity written by `name` (for display or for files). */
  text(name: (elm: CircuitElm, label: string) => string): string {
    const refs = refsOf(this.ast);
    return printExpr(this.ast, (r) => { const x = this.refs[refs.findIndex((y) => y.label === r.label && y.part === r.part)]; return name(x.elm, x.quantity.label); });
  }
}

/** Trace math: A − B (a differential probe between two scoped voltages), A + B, A × B, A ÷ B, ∫A dt, dA/dt. */
export type MathOp = "sub" | "add" | "mul" | "div" | "int" | "der";
export const MATH_OPS: MathOp[] = ["sub", "add", "mul", "div", "int", "der"];

/**
 * A trace computed from the scope's other traces each timestep (never from another math trace).
 * It sits after them in the scope, isn't a CircuitJS plot, and saves as NodeForge metadata.
 */
export class MathTrace extends ScopeTrace {
  private acc = 0;
  private prevValue = NaN;
  private prevT = NaN;

  constructor(readonly op: MathOp, readonly a: ScopeTrace, readonly b: ScopeTrace | null) {
    super(a.elm, -1);
  }

  override get unit(): string {
    const ua = this.a.unit, ub = this.b?.unit ?? "";
    switch (this.op) {
      case "sub": case "add": return ua;
      case "mul": return ua === "V" && ub === "A" || ua === "A" && ub === "V" ? "W" : `${ua}·${ub}`;
      case "div": return ua === "V" && ub === "A" ? "Ω" : ua === ub ? "" : `${ua}/${ub}`;
      case "int": return ua === "W" ? "J" : ua === "A" ? "C" : `${ua}·s`;
      case "der": return `${ua}/s`;
    }
  }

  override read(): number {
    return NaN;
  }

  /** This timestep's value from its operands' (b: 0 for one-operand ops). */
  compute(a: number, b: number, t: number): number {
    let v: number;
    switch (this.op) {
      case "sub": v = a - b; break;
      case "add": v = a + b; break;
      case "mul": v = a * b; break;
      case "div": v = b === 0 ? NaN : a / b; break;
      case "int":
        if (Number.isFinite(this.prevT) && t > this.prevT) this.acc += ((a + this.prevValue) / 2) * (t - this.prevT);
        v = this.acc;
        break;
      case "der":
        v = Number.isFinite(this.prevT) && t > this.prevT ? (a - this.prevValue) / (t - this.prevT) : 0;
        break;
    }
    this.prevValue = a;
    this.prevT = t;
    return v;
  }

  /** Start over (an integral from zero). */
  reset(): void {
    this.acc = 0;
    this.prevValue = this.prevT = NaN;
  }
}
