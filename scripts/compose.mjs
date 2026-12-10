// Runs Compose with whichever engine this machine has: Docker (e.g. macOS) or Podman (e.g. Windows).
// Set CONTAINER_ENGINE=docker|podman in .env to skip auto-detection. Usage: node scripts/compose.mjs up -d
import { spawnSync } from "node:child_process";

const works = (cmd, args) => spawnSync(cmd, [...args, "version"], { stdio: "ignore" }).status === 0;

const engine =
  process.env.CONTAINER_ENGINE ||
  (works("docker", ["compose"]) ? "docker" : works("podman-compose", []) ? "podman" : null);

if (engine !== "docker" && engine !== "podman") {
  console.error(
    engine
      ? `CONTAINER_ENGINE must be "docker" or "podman", got "${engine}".`
      : "No container engine found: install Docker (docker compose) or Podman (podman-compose).",
  );
  process.exit(1);
}

const [cmd, ...pre] = engine === "docker" ? ["docker", "compose"] : ["podman-compose"];
const { status } = spawnSync(cmd, [...pre, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(status ?? 1);
