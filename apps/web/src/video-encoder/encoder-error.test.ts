import { describe, expect, it } from "vite-plus/test";
import { EncoderError, toFailure } from "./encoder-error";

function named(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe("EncoderError", () => {
  it("uses the code as the message when no detail is given", () => {
    const error = new EncoderError("cancelled");
    expect(error.message).toBe("cancelled");
    expect(error.name).toBe("EncoderError");
    expect(error.code).toBe("cancelled");
  });
});

describe("toFailure", () => {
  it("passes an EncoderError code and detail through", () => {
    expect(toFailure(new EncoderError("cannot-encode", "too big"))).toEqual({
      error: "cannot-encode",
      detail: "too big",
    });
  });

  it("maps a quota error during write to no-space", () => {
    expect(toFailure(named("QuotaExceededError", "full"), { during: "write" }).error).toBe(
      "no-space",
    );
  });

  it("maps a quota error during read to failed", () => {
    expect(toFailure(named("QuotaExceededError", "full"), { during: "read" }).error).toBe("failed");
  });

  it("maps unreadable files during read to unreadable", () => {
    expect(toFailure(named("NotReadableError", "busy"), { during: "read" }).error).toBe(
      "unreadable",
    );
    expect(toFailure(named("NotFoundError", "gone"), { during: "read" }).error).toBe("unreadable");
  });

  it("maps unreadable names during write to failed", () => {
    expect(toFailure(named("NotReadableError", "busy"), { during: "write" }).error).toBe("failed");
  });

  it("names unknown errors in the detail", () => {
    expect(toFailure(named("TypeError", "bad"))).toEqual({
      error: "failed",
      detail: "TypeError: bad",
    });
  });

  it("names non-Error values as UnknownError", () => {
    expect(toFailure("oops")).toEqual({ error: "failed", detail: "UnknownError: oops" });
  });

  it("removes the file name from the detail", () => {
    const failure = toFailure(new Error("cannot open clip.mov"), { fileName: "clip.mov" });
    expect(failure.detail).toBe("Error: cannot open <file>");
  });

  it("limits the detail to 200 characters", () => {
    expect(toFailure(new Error("x".repeat(300))).detail?.length).toBe(200);
  });
});
