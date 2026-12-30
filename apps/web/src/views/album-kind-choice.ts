import { watch } from "@mantaq/lit";
import { html } from "lit-html";
import { t } from "../copy/copy";
import { newAlbumKind, newAlbumKindActor } from "../machines/new-album-kind-machine";

interface KindOptions {
  title: unknown;
  about: unknown;
  /** Ties the radio to the line that says what it does. */
  aboutId: string;
  isChosen: boolean;
  choose: () => void;
}

/** The radio lies over the whole card, so the card is what a finger hits. */
function kindCard(kind: KindOptions) {
  const look = kind.isChosen ? "ui-radio-card-checked" : "ui-radio-card";
  return html`<label
    class="relative flex items-center justify-center text-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${look}"
  >
    <input
      class="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
      type="radio"
      name="album-kind"
      aria-describedby=${kind.aboutId}
      .checked=${kind.isChosen}
      @change=${kind.choose}
    />
    ${kind.title}
  </label>`;
}

/** Both lines take the same place, so the sheet keeps its height when the other kind is picked. */
function kindAbout(kind: KindOptions) {
  const visibility = kind.isChosen ? "" : "invisible";
  return html`<p id=${kind.aboutId} class="col-start-1 row-start-1 ${visibility}">${kind.about}</p>`;
}

function chooseOriginals() {
  newAlbumKind.choose("originals");
}

function chooseCopies() {
  newAlbumKind.choose(undefined);
}

/** What a new album holds, which is set once. Only the picked kind says what it does. */
export function albumKindChoice() {
  return watch(newAlbumKindActor, ({ context: { kind } }) => {
    const originals = {
      title: t("originals.originals"),
      about: t("originals.originals_about"),
      aboutId: "album-kind-originals",
      isChosen: kind === "originals",
      choose: chooseOriginals,
    };
    const copies = {
      title: t("originals.copies"),
      about: t("originals.copies_about"),
      aboutId: "album-kind-copies",
      isChosen: kind === undefined,
      choose: chooseCopies,
    };
    return html`<div
      class="mt-4 text-sm"
      role="radiogroup"
      aria-labelledby="album-kind-label"
      aria-describedby="album-kind-fixed"
      data-album-kinds
    >
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <span id="album-kind-label" class="font-medium text-fg">${t("originals.what_it_holds")}</span>
        <span id="album-kind-fixed" class="text-muted">${t("originals.kind_is_fixed")}</span>
      </div>
      <div class="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
        ${kindCard(originals)} ${kindCard(copies)}
      </div>
      <div class="mt-2 grid text-muted">
        ${kindAbout(originals)} ${kindAbout(copies)}
      </div>
    </div>`;
  });
}
