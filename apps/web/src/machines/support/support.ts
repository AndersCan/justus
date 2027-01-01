import { gateway } from "../../gateway";
import { onPageChange } from "../router-machine";
import { supportClosed, supportMachine, supportOpened } from "./support-machine";

/** The one actor behind the Contact support sheet. */
export const supportActor = supportMachine.create({
  port: { report: () => gateway.peers.report() },
});

interface OpenOptions {
  /** The peer whose sheet the person comes from. */
  aboutId?: string;
}

export const support = {
  open: (options: OpenOptions = {}) =>
    supportActor.send(supportOpened.create({ ...options, at: Date.now() })),
  close: () => supportActor.send(supportClosed.create()),
};

/** The sheet goes with the page under it, as on Back. Called once, at the start. */
export function closeSupportWithPage(): void {
  onPageChange(support.close);
}
