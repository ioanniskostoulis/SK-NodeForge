// Console help comes from the command definitions (command-definitions.ts): the shared commands' help only from the shell.
// Licensed under the GNU General Public License v2 or later. See LICENSE.
import { APP_COMMANDS, SHARED } from "./commands";
import { createHelpCatalog } from "forge-shell/app/shared-commands";
import { commandHelp as formatCommandHelp, generalHelp as formatGeneralHelp } from "forge-shell/app/command-help";
export { invalidUsage } from "forge-shell/app/command-help";
import type { ConsoleResult } from "./terminal";

/** The help catalogue: the shared commands' help only from the shell, then NodeForge's own, from their definitions. */
export const helpCatalog = createHelpCatalog({
  shared: SHARED,
  commands: APP_COMMANDS,
  noDocumentMessage: "Open a circuit first.",
});

export function commandHelp(topic: string, noCircuit = false): ConsoleResult {
  return formatCommandHelp(topic, noCircuit, helpCatalog);
}

export function generalHelp(noCircuit = false): ConsoleResult {
  return formatGeneralHelp(noCircuit, helpCatalog);
}
