// Licensed under the GNU General Public License v2 or later. See LICENSE.

import { numberText } from "forge-shell/app/formats";
import { expandPrefix, parseQuantity } from "forge-shell/app/quantity";
import { formatNumber, SI_PREFIXES } from "forge-shell/app/number-format";

/** A line that carries numbers ("V = 4.7 mV"), each written in the format Settings chose; names keep their digits. */
export const writtenNumbers = (line: string): string => line.replace(/(?<![\p{L}\d._])\d+(?:\.\d+)?(?![\p{L}\d])/gu, (number) => numberText(number));

/** Plane angle and percent are written against the number: 90°, 20%. */
const NO_SPACE = new Set(["°", "%"]);

/** The value at `digits` significant digits, so the shell writes it without trailing zeros. */
const rounded = (v: number, digits: number) => Number(v.toPrecision(Math.max(1, Math.min(21, digits))));

/**
 * The shell's SI prefix notation at `digits` significant digits: si(4700, "Ω") = "4.7 kΩ", si(0.0123, "A") = "12.3 mA",
 * with a true minus sign. NaN is a dash; °C and °F are written as they are (0.5 °C, never 500 m°C).
 */
export function si(v: number, unit: string, spaced = true, digits = 3): string {
  const sp = spaced && unit && !NO_SPACE.has(unit) ? " " : "";
  if (Number.isNaN(v)) return "–" + sp + unit;
  const value = Math.abs(v) < 1e-14 ? 0 : rounded(v, digits);
  const text = unit.startsWith("°") || unit === "%"
    ? formatNumber(value, { notation: "fixed", decimals: null, unit: unit || undefined })
    : formatNumber(value, { notation: "si", decimals: null, unit: unit || undefined });
  const joined = unit ? text : text.replace(" ", "");
  return spaced ? joined : joined.replace(" ", "");
}

/** The SI prefix exponent of a size, kilo-style steps from femto to tera. */
function prefixExponent(size: number): number {
  if (size < 1e-14) return 0;
  return Math.max(-15, Math.min(12, Math.floor(Math.log10(size / 0.9995) / 3) * 3));
}

/**
 * Labels for one axis in one form of its unit: the SI prefix of its largest value, and as many
 * decimals as its step needs, the same on every label (0.5 V, 1.0 V, 1.5 V; never 500mV and 1V).
 */
export function axisFormat(max: number, step: number, unit: string): (v: number) => string {
  const exponent = unit.startsWith("°") ? 0 : prefixExponent(Math.abs(max));
  const scale = 10 ** exponent, label = `${SI_PREFIXES[exponent] ?? ""}${unit}` || undefined;
  const decimals = step > 0 ? Math.min(6, Math.max(0, Math.ceil(-Math.log10(step / scale) - 1e-9))) : 0;
  return (v: number) => {
    const x = v / scale;
    return formatNumber(Number(x.toFixed(decimals)) === 0 ? 0 : x, { notation: "fixed", decimals, unit: label });
  };
}

/**
 * The one reader of a typed value outside a field (the Terminal, a slider's text), built on the shell's: "4.7k", "4k7",
 * "10u", "2.2 µF", "2meg" ("M" is mega, "m" milli), "5e-3". NaN for anything else, a value in another kind of unit ("5V"
 * in Ω) included. The decimal mark is a point, so a comma is refused.
 */
export const readValue = (text: string, unit: string): number => {
  const plain = text.trim().replace(/−/g, "-");
  return parseQuantity(expandPrefix(plain, unit), unit);
};
