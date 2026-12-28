import type { ComputerCode } from "./types";

/** The page people open from a chat. What is after the "#" is never sent by a browser. */
export const JOIN_PAGE = "https://anderscan.github.io/justus/join/";

function encoded(text: string): string {
  return encodeURIComponent(text).replace(/[!'()*]/g, (mark) => {
    return `%${mark.charCodeAt(0).toString(16).toUpperCase()}`;
  });
}

/** The link in the QR code of a computer. docs/site/public/join/join.js reads it; scripts/join-page.test.ts pins both. */
export function buildComputerLink(code: ComputerCode): string {
  // The name is not the last: a full stop typed after the link would become part of it.
  return `${JOIN_PAGE}#c=${code.secret}&m=${code.computer}&n=${encoded(code.name)}&v=1`;
}

/** The link in the QR code a computer shows for a new phone of its person. The join page reads it too. */
export function buildNewPhoneLink(code: ComputerCode): string {
  return `${JOIN_PAGE}#b=${code.secret}&m=${code.computer}&n=${encoded(code.name)}&v=1`;
}
