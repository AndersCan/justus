import { MessageProtocol, MessageType } from "@ekrooh/bare/core";
import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import type { AlbumHelper, FolderSummary, SyncStatus } from "../packages/core/src/photos/types.ts";
import { albumCard, openAlbum, openPeople, startAlbum } from "./album-pages.ts";
import { copyText } from "./copy.ts";
import { askToRemove, openPersonSheet } from "./person-sheet.ts";

test.use({ viewport: { width: 390, height: 844 } });

const HOME = { identity: "a".repeat(64), key: "1".repeat(64), name: "Home" };
const WORK = { identity: "b".repeat(64), key: "2".repeat(64), name: "Work" };
const ODA = { identity: "c".repeat(64), key: "3".repeat(64), name: "Oda" };

const protocol = new MessageProtocol();

interface TellOptions {
  cause: "presence";
}

/** The album as the backend tells of it, with people this one phone cannot have by itself. */
class PretendAlbum {
  helper: AlbumHelper | undefined;
  role: FolderSummary["role"] = "creator";
  /** The backend refuses the next choice. */
  isFull = false;
  readonly chosen: (string | null)[] = [];
  /** Calls that get this result and never reach the worklet, by event. */
  readonly answers = new Map<string, object>();
  #page: WebSocketRoute | undefined;

  /** Every answer about the album gets these people and this choice; the rest is the real worklet's. */
  async standIn(page: Page) {
    await page.routeWebSocket(/.*/, (socket) => {
      this.#page = socket;
      const worklet = socket.connectToServer();
      socket.onMessage((frame) => {
        const header = typeof frame === "string" ? undefined : protocol.decode(frame)?.header;
        if (header?.type === "INVOKE_REQUEST" && header.event === "photos.setHelper") {
          this.#choose((header.args as { identity: string | null }).identity);
          const { pluginId, event, requestId } = header;
          const message = "Cannot save the helper: disk full";
          const answer = this.isFull
            ? { error: { code: "HOST_ERROR", message } }
            : { result: { ok: true } };
          this.#send({ type: "INVOKE_RESPONSE", pluginId, event, requestId, ...answer });
          return;
        }
        const result = header?.type === "INVOKE_REQUEST" && this.answers.get(header.event);
        if (result) {
          const { pluginId, event, requestId } = header;
          this.#send({ type: "INVOKE_RESPONSE", pluginId, event, requestId, result });
          return;
        }
        worklet.send(frame);
      });
      worklet.onMessage((frame) => {
        const message = typeof frame === "string" ? undefined : protocol.decode(frame);
        const header = message?.header;
        const isStatus = header?.type === "INVOKE_RESPONSE" && header.event === "photos.status";
        const isList = header?.type === "INVOKE_RESPONSE" && header.event === "photos.folders";
        if (!message || !header || !(isStatus || isList) || !("result" in header)) {
          socket.send(frame);
          return;
        }
        const result = isStatus
          ? this.#status(header.result as SyncStatus)
          : this.#list(header.result as { folders: FolderSummary[] });
        this.#send({ ...header, result });
      });
    });
  }

  #choose(identity: string | null) {
    this.chosen.push(identity);
    if (this.isFull) return;
    const person = [HOME, WORK].find((each) => each.identity === identity);
    this.helper = person && { ...person, answersOnTheWay: 0, connected: true, state: "waiting" };
  }

  #send(header: object) {
    this.#page?.send(Buffer.from(protocol.encode(MessageType.ENVELOPE, header as never)));
  }

  /** Something changed at the backend, and it says so. */
  tell(change: Partial<AlbumHelper>, options?: TellOptions) {
    if (this.helper) this.helper = { ...this.helper, ...change };
    const args = { cause: options?.cause ?? "enroll" };
    this.#send({ type: "DISPATCH", pluginId: "justus.photos", event: "photos.changed", args });
  }

  #album(folder: FolderSummary): FolderSummary {
    if (folder.name !== "Trip") return folder;
    const identities = [HOME, WORK, ODA].map(({ identity, key }) => ({ identity, key }));
    return { ...folder, helper: this.helper, identities, members: 4, role: this.role };
  }

  #list(list: { folders: FolderSummary[] }) {
    return { ...list, folders: list.folders.map((folder) => this.#album(folder)) };
  }

  #status(status: SyncStatus): SyncStatus {
    if (status.folder.name !== "Trip") return status;
    const others = [HOME, WORK, { ...ODA, viewer: true }];
    const members = others.map((person) => {
      const isHelper = person.identity === this.helper?.identity;
      const { connected, lastSeenAt } = (isHelper && this.helper) || { connected: true };
      return { ...person, admin: false, connected, lastSeenAt };
    });
    return {
      ...status,
      folder: this.#album(status.folder),
      members: [...status.members.slice(0, 1), ...members],
    };
  }
}

async function openTrip(page: Page): Promise<PretendAlbum> {
  const album = new PretendAlbum();
  await album.standIn(page);
  await startAlbum(page, { name: "Trip" });
  await openPeople(page);
  return album;
}

function rowOf(page: Page, person: { key: string }) {
  return page.locator(`[data-member-key="${person.key}"]`);
}

function computerSwitch(page: Page) {
  return page.getByRole("switch", { name: copyText("computer.is_mine"), exact: true });
}

/** Closes the person's sheet. */
async function closeSheet(page: Page) {
  await page.getByRole("dialog").locator("[data-dismiss]").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("only the Admin has the switch, on someone who can add photos", async ({ page }) => {
  const album = await openTrip(page);
  await openPersonSheet(rowOf(page, HOME));
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "false");
  const offText = `${copyText("computer.what_it_does")} ${copyText("computer.who_can_see")}`;
  await expect(page.getByRole("dialog")).toContainText(offText);
  await closeSheet(page);
  await openPersonSheet(rowOf(page, ODA));
  await expect(page.locator("[data-person-adding]")).toBeVisible();
  await expect(computerSwitch(page)).toHaveCount(0);
  await closeSheet(page);

  album.role = "member";
  album.tell({});
  await openPersonSheet(rowOf(page, HOME));
  // The Admin's other switch goes too, so the page has heard that this phone is not the Admin's.
  await expect(page.locator("[data-person-adding]")).toHaveCount(0);
  await expect(computerSwitch(page)).toHaveCount(0);
});

test("the switch goes from off to waiting to ready, and back when it cannot be saved", async ({
  page,
}) => {
  const album = await openTrip(page);
  const sheet = await openPersonSheet(rowOf(page, HOME));
  await computerSwitch(page).click();
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(sheet).toContainText(copyText("computer.waiting", { name: "Home" }));
  await expect(sheet).toContainText(copyText("computer.who_can_see"));
  album.tell({ state: "ready" });
  await expect(sheet).toContainText(copyText("computer.ready"));
  await expect(sheet).toContainText(copyText("computer.who_can_see"));

  album.isFull = true;
  await computerSwitch(page).click();
  const action = copyText("albums.verb_change");
  const notSaved = copyText("albums.couldn_t_try_again", { action, name: "Home" });
  await expect(page.locator(".justus-toast", { hasText: notSaved })).toBeVisible();
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "true");

  album.isFull = false;
  await computerSwitch(page).click();
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "false");
  expect(album.chosen).toEqual([HOME.identity, null, null]);
});

test("turning on another computer asks first", async ({ page }) => {
  const album = await openTrip(page);
  await openPersonSheet(rowOf(page, HOME));
  await computerSwitch(page).click();
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "true");
  await closeSheet(page);

  await openPersonSheet(rowOf(page, WORK));
  await computerSwitch(page).click();
  const title = copyText("computer.replace", { name: "Work", old: "Home" });
  const question = page.getByRole("dialog", { name: title });
  await expect(question).toBeVisible();
  // The question's buttons are slotted, so they are not found inside the dialog.
  await page.getByRole("button", { name: copyText("invite.cancel"), exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "false");
  expect(album.chosen).toEqual([HOME.identity]);

  await computerSwitch(page).click();
  const use = copyText("computer.use", { name: "Work" });
  await page.getByRole("button", { name: use, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "true");
  await closeSheet(page);
  await openPersonSheet(rowOf(page, HOME));
  await expect(computerSwitch(page)).toHaveAttribute("aria-checked", "false");
});

test("the album, its People page and the list say to keep Justus open until the computer has every answer", async ({
  page,
}) => {
  const album = await openTrip(page);
  const line = page.getByRole("status").getByText(copyText("computer.keep_open", { name: "Home" }));
  await openPersonSheet(rowOf(page, HOME));
  await computerSwitch(page).click();
  await closeSheet(page);
  album.tell({ answersOnTheWay: 2, state: "ready" });
  await expect(line).toBeVisible();
  await openAlbum(page);
  await expect(line).toBeVisible();
  await page.getByRole("link", { name: copyText("gallery.all_albums") }).click();
  await expect(albumCard(page, { name: "Trip" }).first()).toBeVisible();
  await expect(line).toBeVisible();
  album.tell({ answersOnTheWay: 0 });
  await expect(line).toHaveCount(0);
});

test("Settings shows the computer, and whether this phone can reach it", async ({ page }) => {
  const album = await openTrip(page);
  // The worklet here runs on a computer, which offers its own code instead.
  album.answers.set("computers.read", { isComputer: false, computers: [] });
  const connected = copyText("home_computers.connected");
  const unreachable = copyText("home_computers.unreachable");
  await page.goto("/settings");
  const row = page.getByRole("link", { name: copyText("home_computers.title") });
  await expect(row).not.toContainText(connected);
  await row.click();
  await expect(page.getByText(copyText("home_computers.none"))).toBeVisible();

  album.helper = { ...HOME, answersOnTheWay: 0, connected: true, state: "ready" };
  album.tell({});
  const listed = page.getByRole("main").getByRole("listitem").filter({ hasText: HOME.name });
  await expect(listed).toContainText(connected);

  // Only who is connected changed, and the phone lost it more than 30 s ago.
  album.tell({ connected: false, lastSeenAt: Date.now() - 3 * 60_000 }, { cause: "presence" });
  await expect(listed).toContainText(unreachable);
  await page
    .getByRole("main")
    .getByRole("link", { name: copyText("help.settings") })
    .click();
  await expect(row).toContainText(unreachable);
});

test("removing or letting in someone while the computer is off says it may not know yet", async ({
  page,
}) => {
  const album = await openTrip(page);
  album.answers.set("photos.removeMember", { ok: true });
  album.helper = { ...HOME, answersOnTheWay: 0, connected: true, state: "ready" };
  album.tell({});
  const title = copyText("computer_alert.title", { computer: HOME.name });
  const alert = page.getByRole("dialog", { name: title });
  const ok = page.getByRole("button", { name: copyText("invite.ok"), exact: true });
  const remove = page.getByRole("button", { name: copyText("album.remove_2"), exact: true });
  const gone = copyText("album.no_longer_in_phone_on", { name: ODA.name, album: "Trip" });

  await askToRemove(rowOf(page, ODA), { album: "Trip" });
  await remove.click();
  await expect(page.getByText(gone)).toBeVisible();
  await expect(alert).toHaveCount(0);

  album.tell({ connected: false, lastSeenAt: Date.now() - 3 * 60_000 }, { cause: "presence" });
  await askToRemove(rowOf(page, ODA), { album: "Trip" });
  await remove.click();
  await expect(
    page.getByText(copyText("computer_alert.removed", { name: ODA.name })),
  ).toBeVisible();
  await ok.click();
  await expect(alert).toHaveCount(0);

  const requesterKey = "4".repeat(64);
  const ask = { requesterKey, requesterName: "Eli", folderName: "Trip", shareKey: "5".repeat(64) };
  const folderId = decodeURIComponent(new URL(page.url()).pathname.split("/")[2] ?? "");
  const request = { ...ask, folderId, requestedAt: Date.now(), viaInvite: true };
  album.answers.set("photos.requests", { requests: [request], declined: [] });
  album.answers.set("photos.respond", { ok: true });
  album.tell({});
  const accept = copyText("album.accept_as_viewer");
  await page.getByRole("button", { name: accept, exact: true }).click();
  await expect(page.getByText(copyText("computer_alert.let_in"))).toBeVisible();
  await ok.click();
  await expect(alert).toHaveCount(0);
});
