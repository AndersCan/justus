/** True when `host` is a private, loopback or link-local address: a phone on the same network. */
export function isLocalAddress(host: string): boolean {
  if (host.includes(":")) {
    const groups = parseIpv6(host.split("%")[0] ?? "");
    return groups !== undefined && isLocalIpv6(groups);
  }
  const octets = parseIpv4(host);
  return octets !== undefined && isLocalIpv4(octets);
}

function parseIpv4(text: string): number[] | undefined {
  const parts = text.split(".");
  if (parts.length !== 4) return undefined;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    octets.push(octet);
  }
  return octets;
}

function isLocalIpv4(octets: number[]): boolean {
  const first = octets[0];
  const second = octets[1];
  if (first === 10 || first === 127) return true;
  if (first === 172) return second !== undefined && second >= 16 && second <= 31;
  if (first === 192) return second === 168;
  return first === 169 && second === 254;
}

/** Eight 16-bit groups; an IPv4 tail (`::ffff:1.2.3.4`) is turned into its last two groups. */
function parseIpv6(text: string): number[] | undefined {
  const lastColon = text.lastIndexOf(":");
  const tailText = text.slice(lastColon + 1);
  if (!tailText.includes(".")) return parseIpv6Groups(text);
  const dotted = parseIpv4(tailText);
  if (!dotted) return undefined;
  const head = text.slice(0, lastColon);
  const groups = parseIpv6Groups(`${head}:0:0`);
  if (!groups) return undefined;
  groups[6] = (dotted[0] ?? 0) * 256 + (dotted[1] ?? 0);
  groups[7] = (dotted[2] ?? 0) * 256 + (dotted[3] ?? 0);
  return groups;
}

function parseIpv6Groups(text: string): number[] | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const head = parseHexGroups(halves[0] ?? "");
  if (!head) return undefined;
  if (halves.length === 1) return head.length === 8 ? head : undefined;
  const tail = parseHexGroups(halves[1] ?? "");
  if (!tail || head.length + tail.length > 7) return undefined;
  const zeros = Array.from({ length: 8 - head.length - tail.length }, () => 0);
  return [...head, ...zeros, ...tail];
}

function parseHexGroups(text: string): number[] | undefined {
  if (text === "") return [];
  const groups: number[] = [];
  for (const part of text.split(":")) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return undefined;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function isLocalIpv6(groups: number[]): boolean {
  let leadingZeros = true;
  for (const [index, group] of groups.entries()) {
    if (index < 5 && group !== 0) leadingZeros = false;
  }
  const mapped = leadingZeros && groups[5] === 0xffff;
  if (mapped) {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return isLocalIpv4([high >> 8, high & 255, low >> 8, low & 255]);
  }
  let zeroUntilLast = true;
  for (const [index, group] of groups.entries()) {
    if (index < 7 && group !== 0) zeroUntilLast = false;
  }
  const loopback = zeroUntilLast && groups[7] === 1;
  const first = groups[0] ?? 0;
  const linkLocal = (first & 0xffc0) === 0xfe80;
  const uniqueLocal = (first & 0xfe00) === 0xfc00;
  return loopback || linkLocal || uniqueLocal;
}
