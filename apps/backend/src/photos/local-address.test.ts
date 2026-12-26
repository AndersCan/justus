import { describe, expect, it } from "vite-plus/test";
import { isLocalAddress } from "./local-address.ts";

describe("isLocalAddress", () => {
  it("accepts private, loopback and link-local IPv4", () => {
    const hosts = [
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.20",
      "169.254.3.4",
      "127.0.0.1",
    ];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual(hosts.map(() => true));
  });

  it("rejects public, carrier-grade NAT and near-miss IPv4", () => {
    const hosts = ["8.8.8.8", "100.64.0.1", "172.32.0.1", "172.15.0.1", "192.169.0.1", "11.0.0.1"];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual(hosts.map(() => false));
  });

  it("accepts loopback, link-local and unique-local IPv6", () => {
    const hosts = ["::1", "fe80::1", "febf::ffff", "fc00::1", "fd12:3456::9", "fe80::1%en0"];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual(hosts.map(() => true));
  });

  it("rejects public IPv6 and the neighbouring prefixes", () => {
    const hosts = ["2001:db8::1", "fec0::1", "fe00::1", "::2", "2606:4700::1111"];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual(hosts.map(() => false));
  });

  it("judges IPv4-mapped IPv6 by its IPv4 part", () => {
    const hosts = ["::ffff:192.168.0.7", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "::ffff:100.64.1.1"];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual([true, true, false, false]);
  });

  it("rejects empty and malformed text", () => {
    const hosts = [
      "",
      "localhost",
      "192.168.1",
      "192.168.1.256",
      "192.168.1.1.1",
      "192.168.a.1",
      "::g",
      ":::1",
      "1::2::3",
      "fe80:",
    ];
    expect(hosts.map((host) => isLocalAddress(host))).toEqual(hosts.map(() => false));
  });
});
