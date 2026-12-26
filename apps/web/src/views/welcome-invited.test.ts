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

import { gateway } from "../gateway";
import { buildInviteLink } from "../utils/invite-link";
import { join } from "../machines/sharing/join-request";
import { onboarding, onboardingActor, onboardingViewModel } from "../machines/onboarding-machine";
import { copy, t } from "../copy/copy";
import { cardsStep, chooseStep } from "./welcome";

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

  test("a newer link for the same album replaces the one kept, with its later end", async () => {
    const expiresAt = 4_102_444_800_000;
    join.openLink(
      buildInviteLink({
        code: "a".repeat(64),
        owner: "b".repeat(64),
        album: "Trip",
        ownerName: "Nils",
        expiresAt,
      }),
    );
    vi.mocked(gateway.setName).mockResolvedValue([null, { name: "Ingrid" }] as never);
    onboarding.skip();
    onboarding.editName("Ingrid");
    onboarding.saveProfile();
    await vi.waitFor(() =>
      expect(onboardingActor.snapshot().context.invite?.expiresAt).toBe(expiresAt),
    );
  });

  test("the last step keeps the invite first, and opens it again after Not now", async () => {
    const { invite } = onboardingActor.snapshot().context;
    expect(invite?.code).toBe("a".repeat(64));
    const box = document.createElement("div");
    document.body.append(box);
    join.welcomeEnded();
    join.notNow();
    render(chooseStep({ invite }), box);
    const opened = box.querySelector("[data-opened-invite]");
    const create = box.querySelector("[data-create-album]");
    expect(create && opened?.compareDocumentPosition(create)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(box.querySelector("details [data-join-input]")).not.toBeNull();
    const openLink = vi.spyOn(join, "openLink");
    opened?.querySelector("button")?.click();
    expect(openLink).toHaveBeenCalledWith(expect.stringContaining("a".repeat(64)));
    openLink.mockRestore();
  });

  test("the single card shows no Skip, no dots and Continue", () => {
    const box = document.createElement("div");
    document.body.append(box);
    render(cardsStep(0, { cardCount: 1 }), box);
    const labels = [...box.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toContain(copy("welcome.continue"));
    expect(labels).not.toContain(t("welcome.skip"));
    expect(box.querySelectorAll("span.rounded-full")).toHaveLength(0);
    expect(box.querySelectorAll("p.sr-only")).toHaveLength(0);
  });
});

describe("the card about having no account", () => {
  function boxLines(ownWords?: string) {
    const box = document.createElement("div");
    render(cardsStep(1, { cardCount: 3, ownWords }), box);
    return [...box.querySelectorAll("[data-words-box] p")].map((p) => p.textContent?.trim());
  }

  test("shows the phone's six words and what they are for", () => {
    expect(boxLines("a b c d e f")).toEqual([
      copy("friend_sheet.your_words"),
      "a b c d e f",
      copy("intro_cards.what_words_are_for"),
    ]);
  });

  test("shows no empty box before the words are read", () => {
    expect(boxLines()).toEqual([]);
  });
});
