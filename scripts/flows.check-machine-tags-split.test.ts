import { expect, test } from "vite-plus/test";
import { type DirEntry, machinesShownTwice } from "./flows/machine-pages.ts";

const src = "apps/backend/src/albums/person-in-album-machine.ts";
const docs = "/docs";

/** An in-memory docs folder: keys are page paths under /docs, values their text. */
function docsWith(pages: Record<string, string>) {
  function listDir(dir: string): DirEntry[] {
    const names = new Map<string, boolean>();
    for (const path of Object.keys(pages)) {
      if (!path.startsWith(`${dir}/`)) continue;
      const [name, ...rest] = path.slice(dir.length + 1).split("/");
      names.set(name, names.get(name) === true || rest.length > 0);
    }
    return [...names].map(([name, isDirectory]) => ({ name, isDirectory: () => isDirectory }));
  }
  function readText(file: string): string {
    return pages[file];
  }
  return { listDir, readText };
}

test("a machine tag split over several lines counts as shown", () => {
  const io = docsWith({
    [`${docs}/probe.mdx`]: `<Machine\n  src="${src}"\n/>\n<Machine\n  src="${src}"\n/>\n`,
  });
  expect(machinesShownTwice(docs, io)).toEqual([`probe.mdx: ${src}`]);
});

test("a page in a nested folder is checked too", () => {
  const io = docsWith({
    [`${docs}/guide/deep/probe.mdx`]: `<Machine src="${src}" />\n<Machine src="${src}" />\n`,
  });
  expect(machinesShownTwice(docs, io)).toEqual([`guide/deep/probe.mdx: ${src}`]);
});

test("a machine shown once on each of two pages is not reported", () => {
  const io = docsWith({
    [`${docs}/a.mdx`]: `<Machine src="${src}" />\n`,
    [`${docs}/b.mdx`]: `<Machine\n  src="${src}"\n/>\n`,
  });
  expect(machinesShownTwice(docs, io)).toEqual([]);
});

test("a machine tag with an attribute before src counts as shown", () => {
  const io = docsWith({
    [`${docs}/probe.mdx`]: `<Machine\n  label="x"\n  src="${src}"\n/>\n<Machine\n  label="x"\n  src="${src}"\n/>\n`,
  });
  expect(machinesShownTwice(docs, io)).toEqual([`probe.mdx: ${src}`]);
});
