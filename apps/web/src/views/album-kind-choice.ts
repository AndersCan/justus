import { watch } from "@mantaq/lit";
import { html } from "lit-html";
import { copy, t } from "../copy/copy";
import { newAlbumKind, newAlbumKindActor } from "../machines/new-album-kind-machine";

interface KindCardOptions {
  title: unknown;
  about: unknown;
  isChosen: boolean;
  choose: () => void;
}

function kindCard(options: KindCardOptions) {
  const { title, about, isChosen, choose } = options;
  const look = isChosen ? "ui-radio-card-checked" : "ui-radio-card";
  return html`<button
    type="button"
    role="radio"
    class="w-full text-left ${look}"
    aria-checked=${String(isChosen)}
    @click=${choose}
  >
    <span class="block font-medium">${title}</span>
    <span class="block text-sm font-normal text-muted">${about}</span>
  </button>`;
}

function chooseOriginals() {
  newAlbumKind.choose("originals");
}

function chooseCopies() {
  newAlbumKind.choose(undefined);
}

/** What a new album holds, which is set once. */
export function albumKindChoice() {
  return watch(newAlbumKindActor, ({ context: { kind } }) => {
    const originals = kindCard({
      title: t("originals.originals"),
      about: t("originals.originals_about"),
      isChosen: kind === "originals",
      choose: chooseOriginals,
    });
    const copies = kindCard({
      title: t("originals.copies"),
      about: t("originals.copies_about"),
      isChosen: kind === undefined,
      choose: chooseCopies,
    });
    return html`<div
        class="mt-4 flex flex-col gap-2"
        role="radiogroup"
        aria-label=${copy("originals.what_it_holds")}
        data-album-kinds
      >
        ${originals} ${copies}
      </div>
      <p class="mt-2 text-sm text-muted">${t("originals.kind_is_fixed")}</p>`;
  });
}
