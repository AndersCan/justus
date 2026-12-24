import type { PageHold } from "../machines/page-hold";

/** Back closes the open photo or video before it leaves the page: the viewer has its own history entry. */

const VIEWER_ENTRY = "viewer";

interface ViewerBackHandlers {
  history: Pick<History, "state" | "pushState" | "go" | "scrollRestoration">;
  isViewerOpen: () => boolean;
  closeViewer: () => void;
  /** Closes the menu or sheet over the viewer; false when there is none. */
  closeTopLayer: () => boolean;
  /** Runs `run` once the browser has finished the history step that is landing. */
  afterMove: (run: () => void) => void;
  /** Keeps a page opened during a step of this module from being undone by it. */
  pageHold: Pick<PageHold, "hold" | "release">;
}

export function viewerBack(handlers: ViewerBackHandlers) {
  const { history, isViewerOpen, closeViewer, closeTopLayer, afterMove, pageHold } = handlers;
  // A step this module asked for lands later, as a popstate that must not count as the person's Back.
  let isStepPending = false;

  function isOnViewerEntry(): boolean {
    return history.state?.[VIEWER_ENTRY] === true;
  }

  function stepThroughHistory(delta: 1 | -1) {
    isStepPending = true;
    pageHold.hold();
    history.go(delta);
  }

  /** Adds the entry when the viewer opens, and takes it out when the viewer closes by other means than Back. */
  function matchHistory() {
    if (isStepPending) {
      return;
    }
    const isOpen = isViewerOpen();
    if (isOpen === isOnViewerEntry()) {
      // The viewer can close after Back has landed, so this waits for the close and not only for the step.
      afterMove(restoreScrollAgain);
      return;
    }
    if (isOpen) {
      // Photos that land meanwhile scroll the page to hold it still; the browser would undo that on the way back.
      history.scrollRestoration = "manual";
      history.pushState({ ...history.state, [VIEWER_ENTRY]: true }, "");
      history.scrollRestoration = "auto";
      return;
    }
    stepThroughHistory(-1);
  }

  /** Back on the page's entry with the viewer closed, the browser may place the page again on later visits. */
  function restoreScrollAgain() {
    if (!isViewerOpen() && !isOnViewerEntry()) {
      history.scrollRestoration = "auto";
    }
  }

  /** Asked for after a step landed, so that it runs once the page's own entry is put right. */
  function releasePages() {
    if (!isStepPending) {
      pageHold.release();
    }
  }

  function historyMoved() {
    const isOwnStep = isStepPending;
    isStepPending = false;
    const isBackFromViewer = !isOwnStep && isViewerOpen() && !isOnViewerEntry();
    if (!isBackFromViewer) {
      matchHistory();
      afterMove(releasePages);
      return;
    }
    if (closeTopLayer()) {
      stepThroughHistory(1);
      return;
    }
    closeViewer();
  }

  return { matchHistory, historyMoved };
}
