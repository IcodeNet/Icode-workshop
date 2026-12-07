// Gives one Playwright run its own ports, so two runs on one machine (two agents, two terminals) never collide on
// EADDRINUSE. Call it at the top of a Playwright config: the config runs again in every worker, but the variables are
// already set by then (workers inherit them), so the ports are chosen once per run. To pin a port, set its variable
// yourself; a variable that is already set is never replaced.
import { createServer } from "node:net";

const NAMES = ["WORKSHOP_API_PORT", "WORKSHOP_UI_PORT", "WORKSHOP_SANDBOX_PORT", "ICODE_FIXTURE_PORT"];

export async function useFreePorts() {
  const missing = NAMES.filter((name) => !process.env[name]);
  if (!missing.length) return;
  // Hold every probe open until all ports are known, so the same port is never handed out twice.
  const probes = [];
  try {
    for (let i = 0; i < missing.length; i++) {
      const probe = createServer();
      await new Promise((resolve, reject) => {
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", resolve);
      });
      probes.push(probe);
    }
    missing.forEach((name, i) => (process.env[name] = String(probes[i].address().port)));
  } finally {
    await Promise.all(probes.map((probe) => new Promise((resolve) => probe.close(resolve))));
  }
}
