import { buildComputerLink, cleanPeerText, type ComputerCode } from "@justus/core";

/** Same cap as the backend's MAX_COMPUTER_NAME. */
const MAX_COMPUTER_NAME = 40;
const HEX64 = /^[0-9a-f]{64}$/i;
/** The page link and the `justus://join?` form the hosts open. Invite and friend links have no `c=`. */
const COMPUTER_LINK =
  /(?:https:\/\/anderscan\.github\.io\/justus\/join\/?(?:\?[^\s#]*)?#|justus:\/\/join\?)([^\s]*)/i;

function codeOf(params: URLSearchParams): ComputerCode | undefined {
  const secret = params.get("c");
  const computer = params.get("m");
  if (secret === null || computer === null) return undefined;
  if (!HEX64.test(secret) || !HEX64.test(computer)) return undefined;
  const name = cleanPeerText(params.get("n") ?? "", MAX_COMPUTER_NAME);
  return { secret: secret.toLowerCase(), computer: computer.toLowerCase(), name };
}

/** The link of a computer somewhere in the text; undefined when there is none. */
export function parseComputerLink(text: string): ComputerCode | undefined {
  const match = COMPUTER_LINK.exec(text);
  return match?.[1] === undefined ? undefined : codeOf(new URLSearchParams(match[1]));
}

/** The link of a computer a web address carries: `/join?c=…&m=…&n=…`. */
export function computerLinkFromAddress(address: Pick<Location, "pathname" | "search">) {
  const isJoinPage = address.pathname.toLowerCase().replace(/\/$/, "") === "/join";
  const code = isJoinPage ? codeOf(new URLSearchParams(address.search)) : undefined;
  return code === undefined ? undefined : buildComputerLink(code);
}
