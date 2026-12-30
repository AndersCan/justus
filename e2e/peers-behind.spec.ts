import { expect, test, type Page } from "@playwright/test";
import { MessageProtocol } from "@ekrooh/bare/core";
import { startAlbum } from "./album-pages.ts";
import { copyText } from "./copy.ts";

const protocol = new MessageProtocol();
const NAMES = ["Home computer", "Ben"];

/** The real worklet answers; its status also names phones that run an older Justus. */
async function olderPhonesTurnUp(page: Page) {
  await page.routeWebSocket(/.*/, (socket) => {
    const worklet = socket.connectToServer();
    socket.onMessage((frame) => worklet.send(frame));
    worklet.onMessage((frame) => {
      const message = typeof frame === "string" ? undefined : protocol.decode(frame);
      const header = message?.header;
      const isStatus = header?.type === "INVOKE_RESPONSE" && header.event === "photos.status";
      if (!message || !isStatus || !header.result) {
        socket.send(frame);
        return;
      }
      const result = { ...header.result, peersBehind: NAMES };
      socket.send(Buffer.from(protocol.encode(message.type, { ...header, result })));
    });
  });
}

test("who must update Justus stands above an album and above Settings, one line each", async ({
  page,
}) => {
  await olderPhonesTurnUp(page);
  await startAlbum(page, { name: "Older phones" });
  const lines = page.getByRole("status").filter({ hasText: NAMES[0] }).locator("p");
  const expected = NAMES.map((name) => copyText("notices.needs_to_update_justus", { name }));
  await expect(lines).toHaveText(expected);
  const noticeBox = await lines.last().boundingBox();
  const backBox = await page.locator("[data-back-link]").boundingBox();
  expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(backBox!.y);

  await page.getByRole("link", { name: copyText("app.settings") }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(lines).toHaveText(expected);
});
