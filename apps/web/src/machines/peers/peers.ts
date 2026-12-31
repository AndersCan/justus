import { gateway } from "../../gateway";
import { currentPage, onPageChange } from "../router-machine";
import {
  appHidden,
  pageLeft,
  pageOpened,
  peersMachine,
  peerTapped,
  sheetClosed,
} from "./peers-machine";

/** The one actor the Peers page reads. */
export const peersActor = peersMachine.create({ port: { report: gateway.peers.report } });

export const peers = {
  open: (id: string) => peersActor.send(peerTapped.create({ id })),
  close: () => peersActor.send(sheetClosed.create()),
};

function whatShows(page: Document) {
  if (currentPage()?.route !== "peers") return pageLeft.create();
  return page.visibilityState === "visible" ? pageOpened.create() : appHidden.create();
}

/** Asks only while the page is on screen and the app is in front. Called once, at the start. */
export function askWhilePeersShow(page: Document): void {
  function tell() {
    peersActor.send(whatShows(page));
  }
  tell();
  onPageChange(tell);
  page.addEventListener("visibilitychange", tell);
}
