/** Runs the Python client's own tests. */
import { spawnSync } from "node:child_process";
import { findPython } from "./python-env.js";

const { path, packageDir } = findPython();
const run = spawnSync(path, ["-m", "unittest", "discover", "-s", `${packageDir}/tests`], {
  stdio: "inherit",
  env: { ...process.env, PYTHONPATH: packageDir },
});
process.exit(run.status ?? 1);
