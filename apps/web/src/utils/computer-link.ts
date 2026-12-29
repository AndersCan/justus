import {
  buildComputerLink,
  buildNewPhoneLink,
  cleanPeerText,
  type ComputerCode,
} from "@justus/core";

/** Same cap as the backend's MAX_COMPUTER_NAME. */
const MAX_COMPUTER_NAME = 40;
const HEX64 = /^[0-9a-f]{64}$/i;
/** The page link and the `justus://join?` form the hosts open. The query has a limit, so that a long text full of half links does not stop the app. */
const COMPUTER_LINK =
  /(?:https:\/\/anderscan\.github\.io\/justus\/join\/?(?:\?[^\s#]{0,1000})?#|justus:\/\/join\?)([^\s]*)/i;

/** Whose code it is: `c` adds the computer, `b` brings the albums back to a new phone. Invite and friend links have neither. */
type Purpose = "c" | "b";

interface CodeOptions {
  purpose: Purpose;
}

function codeOf(params: URLSearchParams, options: CodeOptions): ComputerCode | undefined {
  const secret = params.get(options.purpose);
  const computer = params.get("m");
  if (secret === null || computer === null) return undefined;
  if (!HEX64.test(secret) || !HEX64.test(computer)) return undefined;
  const name = cleanPeerText(params.get("n") ?? "", MAX_COMPUTER_NAME);
  return { secret: secret.toLowerCase(), computer: computer.toLowerCase(), name };
}

function codeIn(text: string, options: CodeOptions): ComputerCode | undefined {
  const match = COMPUTER_LINK.exec(text);
  return match?.[1] === undefined ? undefined : codeOf(new URLSearchParams(match[1]), options);
}

/** The link of a computer somewhere in the text; undefined when there is none. */
export function parseComputerLink(text: string): ComputerCode | undefined {
  return codeIn(text, { purpose: "c" });
}

/** The link a computer shows for a new phone somewhere in the text; undefined when there is none. */
export function parseNewPhoneLink(text: string): ComputerCode | undefined {
  return codeIn(text, { purpose: "b" });
}

/** The link of a computer a web address carries: `/join?c=…&m=…&n=…`, or with `b=…` for a new phone. */
export function computerLinkFromAddress(address: Pick<Location, "pathname" | "search">) {
  const isJoinPage = address.pathname.toLowerCase().replace(/\/$/, "") === "/join";
  if (!isJoinPage) return undefined;
  const params = new URLSearchParams(address.search);
  const computer = codeOf(params, { purpose: "c" });
  if (computer !== undefined) return buildComputerLink(computer);
  const newPhone = codeOf(params, { purpose: "b" });
  return newPhone === undefined ? undefined : buildNewPhoneLink(newPhone);
}
