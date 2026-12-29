import { expect, it } from "vite-plus/test";
import { createShareListing } from "./share-listing.ts";

const trip = { folderId: "trip" };

function setup() {
  let time = 0;
  let isBroken = false;
  const asked: string[] = [];
  const listing = createShareListing({
    async list(folderId) {
      asked.push(folderId);
      if (isBroken) throw new Error("not read");
      return asked.length;
    },
    now: () => time,
  });
  return {
    listing,
    asked,
    pass: (ms: number) => void (time += ms),
    break: (now: boolean) => void (isBroken = now),
  };
}

it("lists once for all photos of a share, also when they are asked for together", async () => {
  const { listing, asked } = setup();
  const both = await Promise.all([listing.of("one", trip), listing.of("one", trip)]);
  expect([...both, await listing.of("one", trip)]).toEqual([1, 1, 1]);
  expect(asked).toEqual(["trip"]);
});

it("lists again for another share, another album, and a share that was dropped", async () => {
  const { listing, asked } = setup();
  await listing.of("one", trip);
  listing.drop("two");
  await listing.of("one", trip);
  expect(asked).toHaveLength(1);
  await listing.of("two", trip);
  await listing.of("two", { folderId: "home" });
  listing.drop("two");
  await listing.of("two", { folderId: "home" });
  expect(asked).toEqual(["trip", "trip", "home", "home"]);
});

it("does not keep a list for ever, nor one that failed", async () => {
  const { listing, asked, pass, ...world } = setup();
  world.break(true);
  await expect(listing.of("one", trip)).rejects.toThrow("not read");
  world.break(false);
  expect(await listing.of("one", trip)).toBe(2);
  pass(11 * 60_000);
  expect(await listing.of("one", trip)).toBe(3);
  expect(asked).toHaveLength(3);
});
