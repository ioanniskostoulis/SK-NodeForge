// Licensed under the GNU General Public License v2 or later. See LICENSE.
// The Help dialogs are the shell's, which createApp draws (`hooks.about`); NodeForge supplies its credits, the works it
// includes beyond the shared ones, and the ngspice licence text.

import { SHARED_WORKS, type HelpSection, type IncludedWork, type LicenseText } from "forge-shell/app/about";

/** About + acknowledgements. Keep inherited work and NodeForge's additions distinct. */
const CREDITS: [string, string, string][] = [
  ["Paul Falstad", "original circuit simulator and its component foundations", "https://www.falstad.com/circuit/"],
  ["Iain Sharp", "adapted the simulator for the browser as CircuitJS1", "https://github.com/sharpie7/circuitjs1"],
  ["Rodrigo Hausen", "file import/export and many interface improvements to CircuitJS1", "https://github.com/sharpie7/circuitjs1"],
  ["CircuitJS1 contributors", "components, fixes, examples and translations", "https://github.com/sharpie7/circuitjs1"],
  ["ngspice contributors", "device-model work adapted for the NodeForge engine; accuracy reference", "https://ngspice.sourceforge.io/"],
];

/** About's own sections (Help sections: heading and text, rendered by the shell). */
export const ABOUT_SECTIONS: HelpSection[] = [
  {
    heading: "Built on earlier work",
    text: "NodeForge began as a TypeScript port of CircuitJS1. Its original simulator, much of its part behavior and its example circuit library are inherited from that project. This work made NodeForge possible.\n\n"
      + CREDITS.map(([name, what]) => `- ${name}: ${what}`).join("\n"),
  },
  {
    heading: "Developed further for NodeForge",
    text: "NodeForge's desktop and browser interface, command console and NodeForge engine add error-controlled simulation, SPICE device models and circuit analysis alongside CircuitJS compatibility. Results are checked against ngspice.",
  },
];

/** What NodeForge includes from others: its own sources first, then the works every Forge app includes. */
export const INCLUDED: IncludedWork[] = [
  ["CircuitJS1", "engine, file formats, part geometry and example circuits; GPL v2 or later", "https://github.com/sharpie7/circuitjs1"],
  ["ngspice", "device equations adapted for the NodeForge engine; Modified BSD, text below", "https://github.com/ngspice/ngspice"],
  ...SHARED_WORKS,
  ["GFS Artemisia", "the letter in the app icon (font not bundled)", "https://ctan.org/pkg/gfsartemisia"],
];

/** Licenses lists NodeForge's own, what it includes from others, the GPL, then these terms (the ngspice licence without its copyright header). */
export const LICENSE_TEXTS: LicenseText[] = [{ heading: "ngspice, Modified BSD license", url: "licenses/ngspice-modified-bsd.txt", skipParagraphs: 1 }];
