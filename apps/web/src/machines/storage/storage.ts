import type { ClearProgress, ClearRequest } from "@justus/core";
import { gateway } from "../../gateway";
import {
  clearAsked,
  pageOpened,
  progressed,
  storageMachine,
  type StoragePort,
} from "./storage-machine";

const port: StoragePort = {
  async read() {
    const [error, report] = await gateway.storage();
    if (error) throw error;
    return report;
  },
  async clear(request) {
    const [error, result] = await gateway.clearSpace(request);
    if (error) throw error;
    return result;
  },
};

export const storageActor = storageMachine.create({ port });

/** The storage machine, as calls the page and the pushes make. */
export const storage = {
  open: () => storageActor.send(pageOpened.create()),
  clear: (request: ClearRequest) => storageActor.send(clearAsked.create(request)),
  progressed: (progress: ClearProgress) => storageActor.send(progressed.create(progress)),
};
