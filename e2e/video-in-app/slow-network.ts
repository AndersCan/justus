import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** One way to slow this computer's own network, and back. */
interface Limit {
  slow(): void;
  restore(): void;
}

interface SudoOptions {
  /** Text for a command that reads its rules from there. */
  input?: string;
}

function sudo(command: string, options: SudoOptions = {}): void {
  const { input } = options;
  const [stdin, text] =
    input === undefined ? ["inherit" as const, {}] : ["pipe" as const, { input }];
  execFileSync("sudo", command.split(" "), { stdio: [stdin, "inherit", "inherit"], ...text });
}

const linux: Limit = {
  slow: () => sudo("tc qdisc replace dev lo root tbf rate 20mbit burst 128kb latency 100ms"),
  restore: () => sudo("tc qdisc del dev lo root"),
};

const RULES = "/etc/pf.conf";
const ANCHOR = "justus-slow-video";

/** The firewall hands what goes through the loopback device to a pipe of limited width. */
const mac: Limit = {
  slow() {
    sudo("dnctl pipe 1 config bw 20Mbit/s");
    const anchors = `dummynet-anchor "${ANCHOR}"\nanchor "${ANCHOR}"\n`;
    sudo("pfctl -q -f -", { input: `${readFileSync(RULES, "utf8")}\n${anchors}` });
    const rule = "dummynet in quick on lo0 proto tcp from any to any pipe 1\n";
    sudo(`pfctl -q -a ${ANCHOR} -f -`, { input: rule });
    sudo("pfctl -q -e");
  },
  restore() {
    // Its counters tell whether the video went through the pipe.
    sudo("dnctl pipe show");
    sudo("pfctl -q -d");
    sudo(`pfctl -q -f ${RULES}`);
    sudo("dnctl -q flush");
  },
};

const limit = process.platform === "darwin" ? mac : linux;

/** Slows this computer's own network, since a player otherwise has the whole video before the jump. Needs sudo. */
export function slowNetwork(): void {
  limit.slow();
}

export function restoreNetwork(): void {
  limit.restore();
}
