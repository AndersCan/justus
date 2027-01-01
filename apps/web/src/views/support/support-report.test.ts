import type { Peer, PeerLink, PeersReport } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { phoneOf, supportMail, supportReport, type SupportReportInput } from "./support-report";

const AT = Date.UTC(2027, 0, 1, 10, 42);
const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A.1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";

const CONNECTED: PeerLink = { state: "connected" };
const LOOKING: PeerLink = { state: "looking" };
const TRYING: PeerLink = { state: "trying" };
const TRYING_AFTER_NOT_FOUND: PeerLink = { state: "trying", trouble: "notFound" };
const STUCK_NOT_FOUND: PeerLink = { state: "stuck", trouble: "notFound" };
const STUCK_NO_ANSWER: PeerLink = { state: "stuck", trouble: "noAnswer" };

interface PeerOptions {
  name: string;
  link: PeerLink;
}

function person(id: string, options: PeerOptions): Peer {
  return { id, name: options.name, albums: ["Summer album"], link: options.link };
}

function computer(id: string, options: PeerOptions): Peer {
  return { ...person(id, options), isOwnComputer: true };
}

interface PeersReportOptions {
  isOnline?: boolean;
}

function peersReport(peers: Peer[], options: PeersReportOptions = {}): PeersReport {
  return { now: AT, isOnline: options.isOnline ?? true, known: [], answered: [], peers };
}

function input(overrides: Partial<SupportReportInput> = {}): SupportReportInput {
  return {
    peers: peersReport([]),
    aboutId: undefined,
    isOnMobileData: false,
    at: AT,
    version: "1.2.3",
    userAgent: ANDROID_WEBVIEW,
    ...overrides,
  };
}

/** The lines after the empty one: how it stands with each peer. */
function peerLines(report: string): string[] {
  const lines = report.split("\n");
  return lines.slice(lines.indexOf("") + 1);
}

describe("supportReport", () => {
  it("writes the version, phone, UTC time, internet, mobile data, a blank line, then the peers", () => {
    const report = supportReport(
      input({
        peers: peersReport([person("ben", { name: "Ben", link: CONNECTED })]),
        isOnMobileData: true,
      }),
    );
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Internet: yes",
        "Mobile data: yes",
        "",
        "Person 1: Connected",
      ].join("\n"),
    );
  });

  it("holds no name, ID, key, address or album", () => {
    const report = supportReport(
      input({
        peers: peersReport([
          person("key-7f3a9c", { name: "Ada Lovelace", link: CONNECTED }),
          computer("laptop-42", { name: "Kitchen laptop", link: LOOKING }),
        ]),
        aboutId: "key-7f3a9c",
      }),
    );
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Internet: yes",
        "Mobile data: no",
        "",
        "This person: Connected",
        "Computer 1: Looking for them",
      ].join("\n"),
    );
  });

  it("puts the peer the person had open first, as This person", () => {
    const report = supportReport(
      input({
        peers: peersReport([
          person("ann", { name: "Ann", link: LOOKING }),
          person("ben", { name: "Ben", link: CONNECTED }),
        ]),
        aboutId: "ben",
      }),
    );
    expect(peerLines(report)).toEqual(["This person: Connected", "Person 1: Looking for them"]);
  });

  it("labels the peer the person had open as This computer when it is their computer", () => {
    const report = supportReport(
      input({
        peers: peersReport([computer("laptop", { name: "Laptop", link: CONNECTED })]),
        aboutId: "laptop",
      }),
    );
    expect(peerLines(report)).toEqual(["This computer: Connected"]);
  });

  it("numbers people from 1, computers apart from them, and people before computers", () => {
    const report = supportReport(
      input({
        peers: peersReport([
          computer("desk", { name: "Desk", link: STUCK_NO_ANSWER }),
          person("ann", { name: "Ann", link: LOOKING }),
          computer("laptop", { name: "Laptop", link: CONNECTED }),
          person("ben", { name: "Ben", link: CONNECTED }),
        ]),
        aboutId: "laptop",
      }),
    );
    expect(peerLines(report)).toEqual([
      "This computer: Connected",
      "Person 1: Looking for them",
      "Person 2: Connected",
      "Computer 1: No answer",
    ]);
  });

  it("labels every peer as one of the others when aboutId is of nobody in peers", () => {
    const report = supportReport(
      input({
        peers: peersReport([
          computer("desk", { name: "Desk", link: STUCK_NO_ANSWER }),
          person("ann", { name: "Ann", link: LOOKING }),
        ]),
        aboutId: "nobody",
      }),
    );
    expect(peerLines(report)).toEqual(["Person 1: Looking for them", "Computer 1: No answer"]);
  });

  it("reads Internet no and No internet for every peer when offline", () => {
    const report = supportReport(
      input({
        peers: peersReport([person("ann", { name: "Ann", link: LOOKING })], { isOnline: false }),
      }),
    );
    expect(report.split("\n").slice(4)).toEqual([
      "Internet: no",
      "Mobile data: no",
      "",
      "Person 1: No internet",
    ]);
  });

  it("writes Mobile data yes when the phone is on mobile data", () => {
    const report = supportReport(input({ isOnMobileData: true }));
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Internet: yes",
        "Mobile data: yes",
        "",
        "Peers: none",
      ].join("\n"),
    );
  });

  it("writes Mobile data no when the phone is not on mobile data", () => {
    const report = supportReport(input({ isOnMobileData: false }));
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Internet: yes",
        "Mobile data: no",
        "",
        "Peers: none",
      ].join("\n"),
    );
  });

  it("writes no mobile data line when it is not known", () => {
    const report = supportReport(input({ isOnMobileData: undefined }));
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Internet: yes",
        "",
        "Peers: none",
      ].join("\n"),
    );
  });

  it("writes Peers: couldn't read and no internet line when peers are undefined", () => {
    const report = supportReport(input({ peers: undefined, isOnMobileData: true }));
    expect(report).toBe(
      [
        "To: cankodeas@gmail.com",
        "Justus 1.2.3",
        "Linux; Android 15; Pixel 8",
        "2027-01-01 10:42 UTC",
        "Mobile data: yes",
        "",
        "Peers: couldn't read",
      ].join("\n"),
    );
  });

  it("writes Peers: none when there are no peers", () => {
    const report = supportReport(input({ peers: peersReport([]) }));
    expect(report.split("\n").slice(-2)).toEqual(["", "Peers: none"]);
  });

  it("names the first 30 peers and then and 2 more for 32 peers", () => {
    const peers = Array.from({ length: 32 }, (_, index) =>
      person(`id-${index}`, { name: `Name ${index}`, link: CONNECTED }),
    );
    const report = supportReport(input({ peers: peersReport(peers), isOnMobileData: undefined }));
    const named = Array.from({ length: 30 }, (_, index) => {
      const number = index + 1;
      return `Person ${number}: Connected`;
    });
    expect(report.split("\n")).toEqual([
      "To: cankodeas@gmail.com",
      "Justus 1.2.3",
      "Linux; Android 15; Pixel 8",
      "2027-01-01 10:42 UTC",
      "Internet: yes",
      "",
      ...named,
      "and 2 more",
    ]);
  });

  it("writes Connecting (before: Not found) for a try under way after a failed one", () => {
    const report = supportReport(
      input({
        peers: peersReport([person("ann", { name: "Ann", link: TRYING_AFTER_NOT_FOUND })]),
      }),
    );
    expect(peerLines(report)).toEqual(["Person 1: Connecting (before: Not found)"]);
  });

  it("writes the status the Peers page shows for each link", () => {
    const report = supportReport(
      input({
        peers: peersReport([
          person("a", { name: "A", link: CONNECTED }),
          person("b", { name: "B", link: LOOKING }),
          person("c", { name: "C", link: TRYING }),
          person("d", { name: "D", link: STUCK_NOT_FOUND }),
        ]),
      }),
    );
    expect(peerLines(report)).toEqual([
      "Person 1: Connected",
      "Person 2: Looking for them",
      "Person 3: Connecting",
      "Person 4: Not found",
    ]);
  });

  it("writes the time in UTC to the minute", () => {
    const report = supportReport(input({ at: Date.UTC(2027, 0, 1, 10, 42, 59) }));
    expect(report.split("\n")[3]).toBe("2027-01-01 10:42 UTC");
  });
});

describe("phoneOf", () => {
  it("a model with its own parentheses stays whole", () => {
    expect(
      phoneOf(
        "Mozilla/5.0 (Linux; Android 10; moto g(7) power Build/QPOS30.52; wv) AppleWebKit/537.36",
      ),
    ).toBe("Linux; Android 10; moto g(7) power");
  });

  it("reads the system and model of an Android WebView without the build or wv", () => {
    expect(phoneOf(ANDROID_WEBVIEW)).toBe("Linux; Android 15; Pixel 8");
  });

  it("reads the system of an iPhone", () => {
    expect(
      phoneOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15"),
    ).toBe("iPhone; CPU iPhone OS 18_2 like Mac OS X");
  });

  it("returns the whole user agent when it has no text in parentheses", () => {
    expect(phoneOf("Justus-Test-Agent/1.0")).toBe("Justus-Test-Agent/1.0");
  });
});

describe("supportMail", () => {
  it("encodes a space in the subject as %20", () => {
    expect(supportMail("Hello", { subject: "Justus help" })).toBe(
      "mailto:cankodeas@gmail.com?subject=Justus%20help&body=%0D%0A%0D%0AHello",
    );
  });

  it("writes each line end as %0D%0A, once", () => {
    expect(supportMail("one\ntwo\r\nthree", { subject: "s" })).toBe(
      "mailto:cankodeas@gmail.com?subject=s&body=%0D%0A%0D%0Aone%0D%0Atwo%0D%0Athree",
    );
  });

  it("starts the body with two empty lines", () => {
    const link = supportMail("Hello", { subject: "s" });
    const body = decodeURIComponent(link.split("&body=")[1]);
    expect(body).toBe("\r\n\r\nHello");
  });
});
