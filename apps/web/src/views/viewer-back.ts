/** Back closes the open photo or video before it leaves the page: the viewer has its own history entry. */

const VIEWER_ENTRY = "viewer";

interface ViewerBackHandlers {
  history: Pick<History, "state" | "pushState" | "go">;
  isViewerOpen: () => boolean;
  closeViewer: () => void;
  /** Closes the menu or sheet over the viewer; false when there is none. */
  closeTopLayer: () => boolean;
}

export function viewerBack(handlers: ViewerBackHandlers) {
  const { history, isViewerOpen, closeViewer, closeTopLayer } = handlers;
  // A step this module asked for lands later, as a popstate that must not count as the person's Back.
  let isStepPending = false;

  function isOnViewerEntry(): boolean {
    return history.state?.[VIEWER_ENTRY] === true;
  }

  function stepThroughHistory(delta: 1 | -1) {
    isStepPending = true;
    history.go(delta);
  }

  /** Adds the entry when the viewer opens, and takes it out when the viewer closes by other means than Back. */
  function matchHistory() {
    if (isStepPending) {
      return;
    }
    const isOpen = isViewerOpen();
    if (isOpen === isOnViewerEntry()) {
      return;
    }
    if (isOpen) {
      history.pushState({ ...history.state, [VIEWER_ENTRY]: true }, "");
      return;
    }
    stepThroughHistory(-1);
  }

  function historyMoved() {
    const isOwnStep = isStepPending;
    isStepPending = false;
    const isBackFromViewer = !isOwnStep && isViewerOpen() && !isOnViewerEntry();
    if (!isBackFromViewer) {
      matchHistory();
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
