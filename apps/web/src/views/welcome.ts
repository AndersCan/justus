import { useAsBackupLink } from "./own-computers/computer-code-part";
import { inNativeShell } from "./photo-picker";
import { albumKindChoice } from "./album-kind-choice";
import { newAlbumKind } from "../machines/new-album-kind-machine";
import { applyPrimaryButtons, joinBox, joinPanel, pendingAsks } from "./albums";
import { html, nothing } from "lit-html";
import { focusOnArrival } from "./arrival-focus";
import { watch } from "@mantaq/lit";
import {
  FOLDERS_STATES,
  folders,
  foldersActor,
  foldersViewModel,
} from "../machines/folders-machine";
import {
  ONBOARDING_STATES,
  onboarding,
  onboardingActor,
  onboardingViewModel,
} from "../machines/onboarding-machine";
import { onStateChange } from "../machines/actor-utils";
import { currentPage, open } from "../machines/router-machine";
import { avatarColor, initialsOf } from "../utils/avatar";
import { gateway } from "../gateway";
import { JOIN_STATES, join, joinActor, joinViewOf } from "../machines/sharing/join-request";
import { isLockStatus } from "./app-lock";
import { toast } from "./toast";
import { errorBanner } from "./error-banner";
import { buildInviteLink, type JoinInvite } from "../utils/invite-link";
import { keepOnPhone } from "../utils/device-prefs";
import { INTRO_CARDS } from "./intro-cards";
import { wordmark } from "./wordmark";
import { hadJustusButton } from "./own-computers/new-phone-sheet";

import { copy, t } from "../copy/copy";
const SEEN_KEY = "justus:welcome-seen";

/** Whether the first-run welcome screen has been dismissed on this install. */
export function hasSeenWelcome(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

/** Persist that the welcome screen has been seen (best-effort). */
export function markWelcomeSeen(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SEEN_KEY, "1");
    keepOnPhone({ key: "welcome-seen", value: "1" });
  } catch {
    // storage unavailable (private mode / non-browser) — ignore
  }
}

// A saved profile means the device is set up; a relaunch must not replay the intro.
onStateChange(onboardingActor, ONBOARDING_STATES, (state) => {
  if (state === "choosingCreateOrJoin") {
    markWelcomeSeen();
    join.welcomeEnded();
  }
});

/**
 * The phone remembers its albums, but the seen flag lives in the page origin, which the Android
 * shell changes on every launch (the worklet picks a free port). An album on the phone means the
 * device is set up: skip the intro instead of replaying it. The name does not tell: the worklet
 * makes one up on a first run.
 */
export function leavesWelcomeForSavedProfile(
  hasAlbums: boolean,
  state: string,
  route: string | undefined,
): boolean {
  return (
    hasAlbums && route === "welcome" && (state === "showingIntroCards" || state === "askingForName")
  );
}

foldersActor.on("change", {
  fn: (snapshot) => {
    const state = String(onboardingActor.snapshot().path[0]);
    if (
      !leavesWelcomeForSavedProfile(
        snapshot.context.folders.length > 0,
        state,
        currentPage()?.route,
      )
    )
      return;
    markWelcomeSeen();
    join.welcomeEnded();
    open("/albums", { replace: true });
  },
});

/** The albums of a lost phone came back: this one is set up. The person has the name they had, unless they just chose one. */
export function endWelcomeWithAlbums(person: string): void {
  const isNamed = onboarding.state() === "choosingCreateOrJoin";
  if (!isNamed && person !== "") folders.rename(person);
  markWelcomeSeen();
  join.welcomeEnded();
  open("/albums", { replace: true });
}

// Turning App lock on from the first-run card confirms itself, as the Settings switch does.
onStateChange(onboardingActor, ONBOARDING_STATES, (state, prev) => {
  if (prev === "turningOnAppLock" && state === "choosingCreateOrJoin")
    toast(copy("welcome.app_lock_is_on"));
});

/** What the page shows: an intro card, the name, App lock, or create or join. States that wait or save keep the same one. */
function shownStep(): string {
  const { path, context } = onboardingActor.snapshot();
  switch (path[0]) {
    case "showingIntroCards":
      return `card-${context.card}`;
    case "choosingCreateOrJoin":
      return "start";
    case "offeringAppLock":
    case "turningOnAppLock":
      return "lock";
    default:
      return "name";
  }
}

let lastStep = shownStep();
// A step opens at its top: on a low screen the page was scrolled down to reach Continue.
onboardingActor.on("change", {
  fn: () => {
    const step = shownStep();
    if (step === lastStep) return;
    lastStep = step;
    if (currentPage()?.route === "welcome") window.scrollTo(0, 0);
  },
});

const LOCK_READ_ATTEMPTS = 3;

/**
 * Tells onboarding whether the phone has a screen lock; elsewhere, or on any error, the card is
 * skipped. The worklet can be busy at the first boot, so a timed-out read is asked again.
 */
export async function readLockForOnboarding(load = gateway.lock.status) {
  if ((window as { BareShell?: boolean }).BareShell !== true) return;
  onboarding.lockReadStarted();
  let reason = "malformed";
  for (let attempt = 1; attempt <= LOCK_READ_ATTEMPTS; attempt++) {
    const [err, status] = await load();
    if (!err && isLockStatus(status)) {
      console.info("[welcome] lock status", status.available, status.enabled);
      onboarding.lockStatusRead(status);
      return;
    }
    reason = err?.message ?? "malformed";
    if (err?.message.startsWith("invoke timeout") && attempt < LOCK_READ_ATTEMPTS) {
      console.warn(`[welcome] lock status read timed out (attempt ${attempt})`);
      continue;
    }
    break;
  }
  console.warn("[welcome] lock status unreadable, App lock offer skipped", reason);
  onboarding.lockReadGaveUp();
}

const OWN_WORDS_ATTEMPTS = 3;

/** Reads this phone's six words for the intro. A phone busy with its first start can miss the call, so it is asked again. */
export async function readOwnWordsForOnboarding(load = gateway.friends.ownWords) {
  for (let attempt = 1; attempt <= OWN_WORDS_ATTEMPTS; attempt++) {
    const [, result] = await load();
    if (result?.words) {
      onboarding.ownWordsRead(result.words);
      return;
    }
  }
  console.warn("[welcome] own words unreadable");
}

/** Tells the intro which invite link is held: an invited person skips the card about deciding who joins, and gets the link back on the last step. */
function keepHeldInvite() {
  const { state, invite } = joinViewOf(joinActor.snapshot());
  if (state === "holdingInviteUntilWelcomeEnds" && invite) onboarding.inviteHeld(invite);
}
onStateChange(joinActor, JOIN_STATES, keepHeldInvite);
// A newer link replaces the held one with no change of state, so it is read again when the name is being saved.
onStateChange(onboardingActor, ONBOARDING_STATES, (state) => {
  if (state === "savingName") keepHeldInvite();
});

// Creating an album finishes onboarding: open it once the create lands, so the
// first thing on screen is where photos go. Joining opens the album when the
// Admin accepts (join-request.ts).
onStateChange(foldersActor, FOLDERS_STATES, (next, prev) => {
  const { error, activeId } = foldersActor.snapshot().context;
  if (
    prev === "creatingAlbum" &&
    next === "showingAlbums" &&
    !error &&
    currentPage()?.route === "welcome"
  ) {
    if (activeId) focusOnArrival(activeId);
    open(activeId ? `/albums/${activeId}` : "/albums", { replace: true });
  }
});

let touchStartX = 0;

/** This phone's six words under the card's text, and what they are for. */
function ownWordsBox(words: string) {
  return html`<div data-words-box>
    <div class="mt-4 rounded-xl border border-line p-4">
      <p class="text-sm text-fg">${t("settings.your_id")}</p>
      <p class="mt-1 break-words text-lg font-semibold text-fg" data-own-words>${words}</p>
    </div>
    <p class="mt-4 text-sm text-fg">${t("intro_cards.what_words_are_for")}</p>
  </div>`;
}

interface CardsStepOptions {
  cardCount: number;
  /** This phone's six words, once read. */
  ownWords?: string;
}

/** One intro card. With more than one, each is as tall as the tallest, so Next stays in one place. */
export function cardsStep(card: number, options: CardsStepOptions) {
  const { cardCount, ownWords } = options;
  const c = INTRO_CARDS[card];
  const last = card === cardCount - 1;
  return html`
    <div
      class="ui-card mx-auto flex max-w-md flex-col p-8 text-center ${cardCount > 1 ? "[@media(min-height:660px)]:min-h-[28rem]" : ""}"
      @touchstart=${(e: TouchEvent) => (touchStartX = e.changedTouches[0].clientX)}
      @touchend=${(e: TouchEvent) => {
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (dx < -40) onboarding.next();
        else if (dx > 40 && card > 0) onboarding.back();
      }}
    >
      ${
        typeof c.icon === "string"
          ? html`<p class="text-5xl" aria-hidden="true">${c.icon}</p>`
          : html`<p class="flex justify-center">${c.icon}</p>`
      }
      <h1 class="mt-4 text-xl font-bold text-fg">${c.title}</h1>
      <p class="mt-2 text-sm text-fg">${c.body}</p>
      ${c.hasOwnWords && ownWords ? ownWordsBox(ownWords) : null}
      ${
        cardCount > 1
          ? html`<div class="mt-auto flex justify-center gap-2 pt-6" role="presentation">
              ${INTRO_CARDS.slice(0, cardCount).map(
                (_, i) =>
                  html`<span
                    class="h-2 w-2 rounded-full ${i === card ? "bg-accent" : "bg-line"}"
                    aria-hidden="true"
                  ></span>`,
              )}
            </div>
            <p class="sr-only">${t("welcome.card_of", { current: card + 1, total: cardCount })}</p>`
          : null
      }
    </div>
    <div class="mx-auto mt-6 flex max-w-md items-center justify-between gap-3">
      ${
        last
          ? html`<span></span>`
          : html`<button class="ui-btn-ghost" type="button" @click=${() => onboarding.skip()}>
              ${t("welcome.skip")}
            </button>`
      }
      <div class="flex gap-2">
        ${
          card > 0
            ? html`<button class="ui-btn-ghost" type="button" @click=${() => onboarding.back()}>
                ${t("welcome.back")}
              </button>`
            : null
        }
        <button class="ui-btn-primary" type="button" @click=${() => onboarding.next()}>
          ${last ? copy("welcome.continue") : copy("welcome.next")}
        </button>
      </div>
    </div>
  `;
}

function avatar(name: string, size: "lg" | "sm" = "lg") {
  const sizeClass = size === "lg" ? "ui-avatar-lg" : "h-8 w-8 text-xs";
  return html`<span
    class="ui-avatar ${sizeClass}"
    style="background:${avatarColor(name)}"
    aria-hidden="true"
    >${initialsOf(name)}</span
  >`;
}

function createLabel(state: ReturnType<typeof foldersViewModel>["state"]): string {
  return state === "creatingAlbum" ? copy("welcome.creating") : copy("start_album.create_album");
}

function profileStep(vm: ReturnType<typeof onboardingViewModel>) {
  const isUnnamed = vm.draftName.trim() === "";
  const continueLabel = vm.saving ? copy("settings.saving") : copy("welcome.continue");
  return html`
    <form
      class="ui-card mx-auto max-w-md space-y-4 p-6"
      @submit=${(e: SubmitEvent) => {
        e.preventDefault();
        const input = (e.target as HTMLFormElement).querySelector("input") as HTMLInputElement;
        const name = input.value.trim();
        if (name) {
          onboarding.editName(name);
          onboarding.saveProfile();
        } else input.focus();
      }}
    >
      <h1 class="text-xl font-bold text-fg">${t("welcome.what_should_we_call_you")}</h1>
      <p class="text-sm text-fg">${t("welcome.your_name_is_shared_only")}</p>
      <div class="flex items-center gap-4">
        <span data-avatar ?hidden=${isUnnamed}>${avatar(vm.draftName)}</span>
        <input
          class="ui-input flex-1"
          placeholder=${copy("settings.your_name")}
          aria-label=${copy("settings.your_name")}
          maxlength="40"
          required
          autocomplete="name"
          spellcheck="false"
          value="${vm.draftName}"
          @input=${(e: Event) => onboarding.editName((e.currentTarget as HTMLInputElement).value)}
        />
      </div>
      ${errorBanner(vm.error, { whatFailed: copy("friends.couldn_t_save_try_again") })}
      <div class="flex justify-between gap-3">
        <button class="ui-btn-ghost" type="button" @click=${() => onboarding.back()}>
          ${t("welcome.back")}
        </button>
        <button class="ui-btn-primary" type="submit" ?disabled=${vm.saving}>
          ${continueLabel}
        </button>
      </div>
    </form>
    ${hadJustusButton()}
  `;
}

function lockStep(vm: ReturnType<typeof onboardingViewModel>) {
  return html`
    <div class="ui-card mx-auto max-w-md space-y-4 p-6">
      <h2 class="text-xl font-bold text-fg">${t("welcome.lock_justus")}</h2>
      <p class="text-sm text-fg">${t("app_lock.uses_your_phone_s_fingerprint")}</p>
      <div class="flex justify-between gap-3">
        <button
          class="ui-btn-ghost"
          type="button"
          ?disabled=${vm.turningOnLock}
          @click=${() => onboarding.skipAppLock()}
        >
          ${t("invite.not_now")}
        </button>
        <button
          class="ui-btn-primary"
          type="button"
          ?disabled=${vm.turningOnLock}
          @click=${() => onboarding.turnOnAppLock()}
        >
          ${t("welcome.enable")}
        </button>
      </div>
    </div>
  `;
}

/** Typing an album name moves the filled button to Create, unless an invite link is already in the box. */
function albumNameTyped(event: Event) {
  const scope = (event.currentTarget as HTMLElement).closest("[data-invite-scope]");
  if (scope) applyPrimaryButtons(scope);
}

/** Whether the link this person came with still has no request: with one, the row under "Waiting to join" takes over. */
function isStillToAsk(invite: JoinInvite, asks: readonly { code: string }[]): boolean {
  return !asks.some((ask) => ask.code === invite.code);
}

/** The link this person came with, first on the page: Not now leaves this way back to it. */
function invitedCard(invite: JoinInvite) {
  function openAgain() {
    join.openLink(buildInviteLink({ ...invite, album: invite.linkAlbum ?? "", ownerName: "" }));
  }
  return html`<section class="ui-card space-y-3 p-5" data-opened-invite>
    <h2 class="ui-label">${t("welcome.you_opened_an_invite_link")}</h2>
    <button class="ui-btn-primary w-full" type="button" @click=${openAgain}>
      ${t("albums.ask_to_join")}
    </button>
  </section>`;
}

/** The paste box for a person who already opened a link: there for another one, but not the next step. */
function foldedJoinPanel() {
  return html`<details class="ui-card p-5">
    <summary class="ui-label ui-fold">${t("albums.join_with_an_invite_link")}</summary>
    <div class="mt-2">${joinBox()}</div>
  </details>`;
}

interface ChooseStepOptions {
  /** The link the person opened before or during the intro. */
  invite?: JoinInvite;
}

export function chooseStep({ invite }: ChooseStepOptions = {}) {
  const opened = invite
    ? watch(foldersActor, ({ context }) =>
        isStillToAsk(invite, context.asks) ? invitedCard(invite) : nothing,
      )
    : nothing;
  const joinPart = invite
    ? watch(foldersActor, ({ context }) =>
        isStillToAsk(invite, context.asks) ? foldedJoinPanel() : joinPanel(),
      )
    : joinPanel();
  const asBackup = inNativeShell() ? useAsBackupLink() : nothing;
  return html`
    <div class="mx-auto max-w-md space-y-4" data-invite-scope>
      <h1 class="text-center text-xl font-bold text-fg">${t("welcome.start_sharing")}</h1>
      ${pendingAsks()} ${opened}
      ${watch(foldersActor, (s) => {
        const vm = foldersViewModel(s);
        const busy = !vm.settled;
        return html`
          ${errorBanner(vm.state === "couldNotLoadAlbums" || vm.fatal ? vm.error : null, {
            whatFailed: copy("error.couldn_t_load_your_albums"),
            onRetry:
              vm.state === "couldNotLoadAlbums" && !vm.fatal ? () => folders.retry() : undefined,
            onReload: vm.fatal ? () => window.location.reload() : undefined,
          })}
          <form
            class="ui-card space-y-3 p-5"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault();
              const input = (e.target as HTMLFormElement).querySelector(
                "input",
              ) as HTMLInputElement;
              const name = input.value.trim();
              if (name) folders.create(name, newAlbumKind.chosen());
            }}
          >
            <input
              class="ui-input"
              data-album-name
              placeholder=${copy("start_album.album_name")}
              aria-label=${copy("start_album.album_name")}
              maxlength="60"
              required
              @input=${albumNameTyped}
            />
            ${albumKindChoice()}
            <wa-button
              variant="neutral"
              appearance="outlined"
              class="w-full"
              data-create-album
              type="submit"
              ?disabled=${busy}
            >
              ${createLabel(vm.state)}
            </wa-button>
            ${errorBanner(vm.state === "couldNotCreateAlbum" ? vm.error : null, { whatFailed: copy("album_from_album.could_not_make") })}
          </form>
        `;
      })}
      ${joinPart} ${hadJustusButton()} ${asBackup}
    </div>
  `;
}

export function welcomeView() {
  return html`
    <div class="mx-auto max-w-xl space-y-6 py-6">
      ${watch(onboardingActor, (os) =>
        watch(foldersActor, (fs) => {
          const vm = onboardingViewModel(os, fs.context.userName);
          if (vm.fatal) {
            return html`<p class="text-center text-sm text-danger-fg" role="alert">
              ${t("welcome.something_went_wrong_reload_the")}
            </p>`;
          }
          // md+: the rail already shows the wordmark; one coral dot per screen.
          const header = html`<h1 class="flex justify-center md:hidden">
            ${wordmark("h-14 w-auto", true)}
          </h1>`;
          const step =
            vm.state === "showingIntroCards"
              ? cardsStep(vm.card, { cardCount: vm.cardCount, ownWords: vm.ownWords })
              : vm.state === "choosingCreateOrJoin"
                ? chooseStep({ invite: vm.invite })
                : vm.state === "offeringAppLock" || vm.state === "turningOnAppLock"
                  ? lockStep(vm)
                  : profileStep(vm);
          return html`${header}${step}`;
        }),
      )}
    </div>
  `;
}
