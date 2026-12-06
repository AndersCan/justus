import { describe, expect, it } from "vite-plus/test";
import { parseCopyEditConfig } from "./config.ts";

describe("parseCopyEditConfig", () => {
  it("is enabled only for VITE_COPY_EDIT=1", () => {
    expect(parseCopyEditConfig({ VITE_COPY_EDIT: "1" })).toEqual({
      enabled: true,
      editsFile: undefined,
    });
    expect(parseCopyEditConfig({ VITE_COPY_EDIT: "0" })).toEqual({
      enabled: false,
      editsFile: undefined,
    });
    expect(parseCopyEditConfig({})).toEqual({ enabled: false, editsFile: undefined });
  });

  it("takes the edits file override, and an empty one means the default", () => {
    expect(parseCopyEditConfig({ JUSTUS_COPY_EDITS_FILE: "test-results/copy-edits.json" })).toEqual(
      {
        enabled: false,
        editsFile: "test-results/copy-edits.json",
      },
    );
    expect(parseCopyEditConfig({ JUSTUS_COPY_EDITS_FILE: "" }).editsFile).toBeUndefined();
  });
});
