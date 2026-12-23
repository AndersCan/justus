import { execFileSync } from "node:child_process";

/** Slows this computer's own network, since a player otherwise has the whole video before the jump. Needs Linux and sudo. */
export function slowNetwork(): void {
  const limit = "tc qdisc replace dev lo root tbf rate 20mbit burst 128kb latency 100ms".split(" ");
  execFileSync("sudo", limit, { stdio: "inherit" });
}

export function restoreNetwork(): void {
  execFileSync("sudo", ["tc", "qdisc", "del", "dev", "lo", "root"], { stdio: "inherit" });
}
