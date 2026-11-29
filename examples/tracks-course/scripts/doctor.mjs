// Track doctor: exit code 0 means the track's toolchain is ready.
import { spawnSync } from "node:child_process";
const track = process.argv[2];
if (track === "node") {
  const major = Number(process.versions.node.split(".")[0]);
  console.log("Node.js " + process.versions.node);
  process.exit(major >= 22 ? 0 : 1);
}
const python = process.platform === "win32" ? "python" : "python3";
const pytest = spawnSync(python, ["-m", "pytest", "--version"], { encoding: "utf8" });
console.log((pytest.stdout || pytest.stderr || "pytest is not installed").trim());
process.exit(pytest.status === 0 ? 0 : 1);
