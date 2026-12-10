import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { inspectFile } from "@mantaq/inspect";

/** The source line where each tap and holders transition is registered, read from the inspected machine. */
async function registrationLines() {
  const loaded = await inspectFile(join(import.meta.dirname, "lightbox-machine.ts"), {
    fuzz: false,
  });
  const machine = loaded.machines.find((m) => m.id === "lightbox");
  if (machine === undefined) throw new Error("lightbox machine not found");
  const lineOf = (id: string) => {
    const edge = machine.edges.find((e) => e.id === id);
    const line = edge?.explanation?.location?.line;
    if (line === undefined) throw new Error(`no registration line for ${id}`);
    return line;
  };
  return {
    tapAlone: lineOf("showingPhotoAlone-TAP_PHOTO-showingPhoto"),
    tapShown: lineOf("showingPhoto-TAP_PHOTO-showingPhotoAlone"),
    holders: lineOf("showingPhoto-OPEN_HOLDERS-showingWhoHasThisPhoto"),
  };
}

describe("lightbox tap and holders registration order", () => {
  /** The site's arrow output depends on the holders sheet being registered after both photo taps, so a swap of those registrations fails here. */
  test("OPEN_HOLDERS is registered after both TAP_PHOTO transitions", async () => {
    const lines = await registrationLines();
    expect(lines.holders).toBeGreaterThan(lines.tapAlone);
    expect(lines.holders).toBeGreaterThan(lines.tapShown);
  }, 60_000);
});
