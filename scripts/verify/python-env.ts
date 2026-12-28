/** Finds a Python that can run the client, or makes one in python/.venv. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CANNOT_RUN } from "./adversarial/core.js";

const packageDir = fileURLToPath(new URL("../../python", import.meta.url));
const win = process.platform === "win32";
const venv = `${packageDir}/.venv/${win ? "Scripts/python.exe" : "bin/python"}`;

export function findPython(): { path: string; packageDir: string } {
  const run = (path: string, ...args: string[]) => spawnSync(path, args, { encoding: "utf8" });
  const ready = (path: string) => run(path, "-c", "import sys, httpx, cryptography, anyio; sys.exit(sys.version_info < (3, 10))").status === 0;
  const candidates = [...(existsSync(venv) ? [venv] : []), "python3", "python"];
  const found = candidates.find(ready);
  if (found) return { path: found, packageDir };
  const base = ["python3", "python"].find((p) => run(p, "-c", "import sys; sys.exit(sys.version_info < (3, 10))").status === 0);
  if (!base) {
    console.log("Python 3.10 or newer is not installed.");
    process.exit(CANNOT_RUN);
  }
  console.log("Installing the Python client's dependencies in python/.venv ...");
  run(base, "-m", "venv", `${packageDir}/.venv`);
  const pip = run(venv, "-m", "pip", "install", "--quiet", "httpx>=0.27", "cryptography>=42", "anyio>=4");
  if (!ready(venv)) throw new Error(`Could not install the Python dependencies: ${(pip.stderr ?? "").trim().split("\n").at(-1)}`);
  return { path: venv, packageDir };
}
