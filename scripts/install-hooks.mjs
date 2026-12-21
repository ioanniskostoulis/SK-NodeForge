// Delete the local Git hook an earlier version installed, which raised the version on every commit.
import { removeVersionHook } from "forge-shell/scripts/version-hook";

removeVersionHook({ marker: "# NodeForge automatic patch version hook" });
