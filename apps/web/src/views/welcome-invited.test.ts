// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

vi.mock("./arrival-focus", () => ({ focusOnArrival: vi.fn(), arrivalFocus: () => undefined }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    lock: { status: vi.fn(), setEnabled: vi.fn() },
    setName: vi.fn(),
    folders: vi.fn(),
    createFolder: vi.fn(),
  },
}));
vi.mock("../machines/router-machine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../machines/router-machine")>()),
  currentPage: () => ({ route: "welcome" }),
  open: vi.fn(),
}));

import { buildInviteLink } from "../utils/invite-link";
import { join } from "../machines/sharing/join-request";
import { onboardingActor, onboardingViewModel } from "../machines/onboarding-machine";
import { copy, t } from "../copy/copy";
import { cardsStep } from "./welcome";

const link = buildInviteLink({
  code: "a".repeat(64),
  owner: "b".repeat(64),
  album: "Trip",
  ownerName: "Nils",
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("an invited person's welcome", () => {
  test("an invite opened during the welcome leaves one card", async () => {
    join.welcomeStarted();
    join.openLink(link);
    await vi.waitFor(() =>
      expect(onboardingViewModel(onboardingActor.snapshot(), "").cardCount).toBe(1),
    );
  });

  test("the single card shows no Skip, no dots and Continue", () => {
    const box = document.createElement("div");
    document.body.append(box);
    render(cardsStep(0, 1), box);
    const labels = [...box.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toContain(copy("welcome.continue"));
    expect(labels).not.toContain(t("welcome.skip"));
    expect(box.querySelectorAll("span.rounded-full")).toHaveLength(0);
    expect(box.querySelectorAll("p.sr-only")).toHaveLength(0);
  });
});
