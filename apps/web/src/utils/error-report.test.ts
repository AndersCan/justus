import { expect, test } from "vite-plus/test";
import { errorReport } from "./error-report";

const base = { version: "1.3.0", userAgent: "Mozilla/5.0 (Linux; Android 14)" };

function errorText(raw: string): string {
  return errorReport({ ...base, raw }).split("\n")[0] ?? "";
}

test("the report has the error, call, time, version and phone lines", () => {
  const report = errorReport({
    raw: "session login rejected",
    call: "justus.photos/list",
    at: Date.UTC(2026, 11, 26, 12, 30, 5),
    ...base,
  });
  expect(report).toBe(
    [
      "Error: session login rejected",
      "Call: justus.photos/list",
      "Time: 2026-12-26T12:30:05.000Z",
      "Justus: 1.3.0",
      "Phone: Mozilla/5.0 (Linux; Android 14)",
    ].join("\n"),
  );
});

test("call and time lines are left out when absent", () => {
  expect(errorReport({ raw: "HTTP 409", ...base })).toBe(
    "Error: HTTP 409\nJustus: 1.3.0\nPhone: Mozilla/5.0 (Linux; Android 14)",
  );
});

test("ordinary messages come out unchanged", () => {
  for (const message of [
    "session login rejected",
    "That photo list is gone; read it again from the start",
    "photos.list: next page does not move on",
    "HTTP 409",
    "12:30:05",
  ]) {
    expect(errorText(message)).toBe(`Error: ${message}`);
  }
});

test("whole invite links are replaced, with or without a query string", () => {
  expect(errorText("open https://anderscan.github.io/justus/join/#abc?x=1 now")).toBe(
    "Error: open [invite link] now",
  );
  expect(errorText("bad justus://join?k=9f&n=2")).toBe("Error: bad [invite link]");
  expect(errorText("justus://join/9f8e7d6c5b4a39281706f5e4d3c2b1a0")).toBe("Error: [invite link]");
});

test("long hex and base64url keys are replaced", () => {
  expect(errorText("key 9f8e7d6c5b4a39281706f5e4d3c2b1a0 failed")).toBe("Error: key [key] failed");
  const base64 = "Qm9iIGFuZCBBbGljZSBrZXkgZm9yIHRoZSB0ZXN0IHRoaW5n_-";
  expect(errorText(`token ${base64}`)).toBe("Error: token [key]");
});

test("IPv4 and IPv6 addresses are replaced", () => {
  expect(errorText("cannot reach 192.168.1.20:8080")).toBe("Error: cannot reach [address]:8080");
  expect(errorText("peer fe80::1ff:fe23:4567:890a done")).toBe("Error: peer [address] done");
});

test("home and app sandbox paths keep only the file name", () => {
  expect(errorText("read /Users/anna/Pictures/IMG_01.jpg")).toBe("Error: read IMG_01.jpg");
  expect(errorText("read /home/anna/docs/a.png failed")).toBe("Error: read a.png failed");
  expect(errorText("at /var/mobile/Containers/Data/x/tmp/clip.mov")).toBe("Error: at clip.mov");
  expect(errorText("at /data/user/0/app/files/pic.jpg")).toBe("Error: at pic.jpg");
});

test("a bare home folder does not show the user name", () => {
  expect(errorText("in /Users/anna")).toBe("Error: in [path]");
});

test("multi-line raw text is redacted as a whole", () => {
  const report = errorReport({ raw: "first line\n/home/anna/a.jpg", ...base });
  expect(report.split("\n").slice(0, 3)).toEqual(["Error: first line", "a.jpg", "Justus: 1.3.0"]);
});
