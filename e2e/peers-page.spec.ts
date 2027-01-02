/** The Peers page in each state a phone can report. The real worklet serves the app; its report and its computers are made up here. */
import { MessageProtocol } from "@ekrooh/bare/core";
import type { Peer, PeerLink, PeersReport } from "../packages/core/src/peers/types.ts";
import type { OwnComputer } from "../packages/core/src/computers/types.ts";
import { expect, type Page, test } from "@playwright/test";
import { copyText } from "./copy.ts";

const protocol = new MessageProtocol();
const SPEED = 3_000_000;

interface Shown {
  peers: Peer[];
  isOnline: boolean;
  /** The person's computers, when the case says them; the worklet's own answer otherwise. */
  computers?: OwnComputer[];
}

interface PeerOptions {
  link: PeerLink;
  id?: string;
  isOwnComputer?: true;
}

function peerOf(name: string, options: PeerOptions): Peer {
  const { link, id = name.toLowerCase(), isOwnComputer } = options;
  return {
    id,
    name,
    albums: ["Trip"],
    link,
    ...(isOwnComputer === undefined ? {} : { isOwnComputer }),
  };
}

interface ReportOptions {
  second: number;
}

/** Each report is one second and one second's bytes after the one before. */
function reportOf(shown: Shown, options: ReportOptions): PeersReport {
  const { second } = options;
  const known = Array.from({ length: 60 }, (_, index) => (index * 7919 + 1).toString(16));
  const peers = shown.peers.map((peer) =>
    peer.link.state === "connected"
      ? { ...peer, traffic: { received: second * SPEED, sent: 0 } }
      : peer,
  );
  return { now: second * 1_000, isOnline: shown.isOnline, known, answered: [], peers };
}

/** The page reads whatever `shown` holds at that moment. */
async function openPeers(page: Page, shown: Shown) {
  let second = 0;
  await page.routeWebSocket(/.*/, (socket) => {
    const worklet = socket.connectToServer();
    socket.onMessage((frame) => worklet.send(frame));
    worklet.onMessage((frame) => {
      const message = typeof frame === "string" ? undefined : protocol.decode(frame);
      const header = message?.header;
      const isReport = header?.type === "INVOKE_RESPONSE" && header.event === "peers.report";
      const isComputers = header?.type === "INVOKE_RESPONSE" && header.event === "computers.read";
      if (message && isComputers && shown.computers !== undefined) {
        const result = { isComputer: false, computers: shown.computers };
        socket.send(Buffer.from(protocol.encode(message.type, { ...header, result })));
        return;
      }
      if (!message || !isReport) {
        socket.send(frame);
        return;
      }
      second += 1;
      const result = reportOf(shown, { second });
      socket.send(Buffer.from(protocol.encode(message.type, { ...header, result })));
    });
  });
  await page.goto("/peers");
}

interface RowOptions {
  name: string;
  isComputer?: true;
}

/** A row of the Peers page: one of your computers, or one of the people. */
function rowOf(page: Page, options: RowOptions) {
  const heading = options.isComputer === true ? "home_computers.title" : "peers.people";
  return page
    .getByRole("region", { name: copyText(heading) })
    .getByRole("listitem")
    .filter({ hasText: options.name });
}

test("each peer says how it stands, and a tap says where it broke and what helps", async ({
  page,
}) => {
  const shown: Shown = {
    isOnline: true,
    peers: [
      peerOf("Ada", { link: { state: "connected" } }),
      peerOf("Ben", { link: { state: "stuck", trouble: "noAnswer" } }),
      peerOf("Cleo", { link: { state: "stuck", trouble: "blocked" } }),
      peerOf("Dan", { link: { state: "looking" } }),
    ],
  };
  await openPeers(page, shown);
  await expect(rowOf(page, { name: "Ada" })).toContainText(
    copyText("peers.getting", { speed: "3.0" }),
  );
  await expect(rowOf(page, { name: "Ben" })).toContainText(copyText("peers.no_answer"));
  await expect(rowOf(page, { name: "Cleo" })).toContainText(copyText("peers.blocked"));
  await expect(rowOf(page, { name: "Dan" })).toContainText(copyText("peers.looking"));

  await rowOf(page, { name: "Ben" }).getByRole("button").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator("[data-broke]")).toHaveText(
    copyText("peers.their_side", { name: "Ben" }),
  );
  await expect(sheet).toContainText(copyText("peers.no_answer_what", { name: "Ben" }));
  await expect(sheet).toContainText(copyText("peers.open_justus_help", { name: "Ben" }));

  // He opens Justus while the sheet is open: it follows him.
  shown.peers[1] = peerOf("Ben", { link: { state: "connected" } });
  await expect(sheet.locator("[data-broke]")).toHaveCount(0);
  await expect(page.locator('svg [data-peer="ben"][data-state="connected"]')).toHaveCount(1);
});

test("without internet the page blames this phone, not the others", async ({ page }) => {
  await openPeers(page, {
    isOnline: false,
    peers: [peerOf("Ben", { link: { state: "stuck", trouble: "notFound" } })],
  });
  await expect(
    page.getByRole("status").filter({ hasText: copyText("peers.offline_help") }),
  ).toBeVisible();
  await rowOf(page, { name: "Ben" }).getByRole("button").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator("[data-broke]")).toHaveText(copyText("peers.your_side"));
  await expect(sheet).toContainText(copyText("peers.offline_help"));
});

test("a small phone with many peers scrolls down only", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const peers = Array.from({ length: 30 }, (_, index) =>
    peerOf(`Bartholomew Featherstonehaugh ${index}`, {
      link: { state: "stuck", trouble: "mustWait" },
    }),
  );
  await openPeers(page, { isOnline: true, peers });
  await expect(rowOf(page, { name: "Bartholomew" })).toHaveCount(30);
  const tooWide = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(tooWide).toBeLessThanOrEqual(0);
});

test("without an album the page says when peers show up", async ({ page }) => {
  await openPeers(page, { isOnline: true, peers: [] });
  await expect(page.locator("[data-peers-page]")).toContainText(copyText("peers.none_yet"));
  await page.getByRole("link", { name: copyText("peers.go_to_albums") }).click();
  await expect(page).toHaveURL(/\/albums$/);
});

test("a computer and a person with the same name sit in different sections", async ({ page }) => {
  await openPeers(page, {
    isOnline: true,
    peers: [
      peerOf("Ada", { id: "ada-computer", link: { state: "connected" }, isOwnComputer: true }),
      peerOf("Ada", { id: "ada-person", link: { state: "looking" } }),
    ],
  });
  const computer = rowOf(page, { name: "Ada", isComputer: true });
  const person = rowOf(page, { name: "Ada" });
  await expect(computer).toHaveCount(1);
  await expect(person).toHaveCount(1);
  await expect(computer.locator("[data-computers-badge]")).toHaveCount(1);
  await expect(person.locator("[data-computers-badge]")).toHaveCount(0);
});

test("somebody nothing gets through to leads to a report for support, without names", async ({
  page,
}) => {
  await openPeers(page, {
    isOnline: true,
    peers: [
      peerOf("Ada", { link: { state: "connected" } }),
      peerOf("Ben", { link: { state: "stuck", trouble: "noAnswer" } }),
      peerOf("Cleo", { link: { state: "stuck", trouble: "blocked" } }),
    ],
  });
  const sheet = page.getByRole("dialog");
  const contact = sheet.getByRole("button", { name: copyText("support.contact") });
  // He only has to open Justus: nothing for support.
  await rowOf(page, { name: "Ben" }).getByRole("button").click();
  await expect(sheet).toContainText(copyText("peers.no_answer_what", { name: "Ben" }));
  await expect(contact).toHaveCount(0);
  await sheet.getByRole("button", { name: copyText("invite.close") }).click();

  await rowOf(page, { name: "Cleo" }).getByRole("button").click();
  await contact.click();
  await expect(sheet).toContainText(`This person: ${copyText("peers.blocked")}`);
  await expect(sheet).toContainText(`Person 1: ${copyText("peers.connected")}`);
  await expect(sheet).not.toContainText(/Ada|Ben|Cleo|Trip/);
  await expect(sheet.getByRole("link", { name: copyText("support.send") })).toHaveAttribute(
    "href",
    /^mailto:/,
  );
});

test("the drawing keeps its size; on a phone on its side it stands beside the lists", async ({
  page,
}) => {
  const shown: Shown = {
    isOnline: true,
    peers: [
      peerOf("Mac", { id: "mac", link: { state: "connected" }, isOwnComputer: true }),
      peerOf("Ada", { link: { state: "connected" } }),
      peerOf("Ben", { link: { state: "stuck", trouble: "noAnswer" } }),
      peerOf("Cleo", { link: { state: "stuck", trouble: "blocked" } }),
    ],
  };
  await page.setViewportSize({ width: 844, height: 390 });
  await openPeers(page, shown);
  const drawing = await page.locator("svg.peer-field").boundingBox();
  const people = await page.locator("[data-peers-people]").boundingBox();
  expect(drawing).not.toBeNull();
  expect(people).not.toBeNull();
  if (drawing === null || people === null) return;
  expect(drawing.x + drawing.width).toBeLessThanOrEqual(people.x);
  expect(drawing.y).toBeGreaterThanOrEqual(0);
  expect(drawing.y + drawing.height).toBeLessThanOrEqual(390);
  const addButton = page
    .getByRole("button", { name: copyText("friend_link.add_a_friend") })
    .first();
  await expect(addButton).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 390, height: 844 });
  const upright = await page.locator("svg.peer-field").boundingBox();
  const addFriend = await addButton.boundingBox();
  const tabBar = await page.locator("[data-tab-bar]").boundingBox();
  expect(upright?.width).toBeLessThanOrEqual(260);
  expect(addFriend).not.toBeNull();
  expect(tabBar).not.toBeNull();
  if (addFriend === null || tabBar === null) return;
  expect(addFriend.y + addFriend.height).toBeLessThanOrEqual(tabBar.y);
});

test("the question mark explains the page, and focus goes back to it", async ({ page }) => {
  await openPeers(page, {
    isOnline: true,
    peers: [peerOf("Ada", { link: { state: "connected" } })],
  });
  const button = page.getByRole("button", { name: copyText("peers.explain_title") });
  await button.click();
  const sheet = page.getByRole("dialog", { name: copyText("peers.explain_title") });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(copyText("peers.explain_connected"));
  await expect(sheet).toContainText(copyText("peers.not_found"));
  await sheet.getByRole("button", { name: copyText("invite.close") }).click();
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();
});

test("leaving the page closes the question mark sheet, so it stays shut on return", async ({
  page,
}) => {
  await page.goto("/albums");
  await page.getByRole("link", { name: copyText("app.peers") }).click();
  await expect(page).toHaveURL(/\/peers$/);
  await page.getByRole("button", { name: copyText("peers.explain_title") }).click();
  await expect(page.getByRole("dialog", { name: copyText("peers.explain_title") })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/albums$/);
  await page.getByRole("link", { name: copyText("app.peers") }).click();
  await expect(page).toHaveURL(/\/peers$/);
  await expect(page.getByRole("dialog", { name: copyText("peers.explain_title") })).toHaveCount(0);
});

test("a connected computer of yours says what is left to save there, not Connected", async ({
  page,
}) => {
  await openPeers(page, {
    isOnline: true,
    peers: [peerOf("Mac", { id: "mac", link: { state: "connected" }, isOwnComputer: true })],
    computers: [
      { identity: "mac", name: "Mac", isOnline: true, saves: { photosLeft: 42, albumsLeft: 0 } },
    ],
  });
  const computer = rowOf(page, { name: "Mac", isComputer: true });
  await expect(computer).toContainText(copyText("own_computers.photos_left_here", { n: 42 }));
  await expect(computer).not.toContainText(copyText("peers.connected"));
});
