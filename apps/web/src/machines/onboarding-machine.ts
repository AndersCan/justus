import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { LockStatus } from "@justus/core";
import type { JoinInvite } from "../utils/invite-link";
import { gateway } from "../gateway";
import { fatalErrorOf, runInvoke, stateNameOf } from "./actor-utils";
import { INTRO_CARD_COUNT } from "../views/intro-cards";
import { foldersActor, nameSeen, type FoldersActor } from "./folders-machine";

import { copy } from "../copy/copy";
/**
 * First-run onboarding: swipeable intro cards, a required profile step, then
 * the create-or-join choice. The card index, name
 * draft and error live in context; and the screen reads them with `watch`.
 */

export { INTRO_CARD_COUNT };

export const ONBOARDING_STATES = [
  "showingIntroCards",
  "askingForName",
  "savingName",
  "waitingForLockStatus",
  "offeringAppLock",
  "turningOnAppLock",
  "choosingCreateOrJoin",
] as const;

const nameOf = stateNameOf(ONBOARDING_STATES);

/** The app's tabs show everywhere except the first-run welcome before the name is saved. */
export function showsAppNav(route: string | undefined, onboardingState: ReturnType<typeof nameOf>) {
  return route !== "welcome" || onboardingState === "choosingCreateOrJoin";
}

/** The onboarding UI's view model as a pure function of the actor snapshot and
 * the device's saved name (owned by folders). */
export function onboardingViewModel(s: Snapshot<OnboardingContext>, userName: string) {
  const state = nameOf(s);
  const fatal = fatalErrorOf(s);
  return {
    card: s.context.card,
    cardCount: s.context.cardCount,
    state,
    saving: state === "savingName" || state === "waitingForLockStatus",
    turningOnLock: state === "turningOnAppLock",
    error: fatal?.message ?? s.context.error,
    fatal: fatal !== null,
    userName,
    // Never prefill from the stored name: it is a generated default, not the person's choice.
    draftName: s.context.draftName ?? "",
    invite: s.context.invite,
    ownWords: s.context.ownWords,
  };
}

/** The person is swiping through the intro cards. */
const showingIntroCards = state("showingIntroCards")();
/** The person is asked for their name, which is required to continue. */
const askingForName = state("askingForName")();
/** The name is being saved; the button shows progress. */
const savingName = state("savingName")();
/** The name is saved but the phone has not yet said whether it has a screen lock. */
const waitingForLockStatus = state("waitingForLockStatus")();
/** The name is saved and the phone has a screen lock: the person is asked whether to lock Justus with it. */
const offeringAppLock = state("offeringAppLock")();
/** The phone's own fingerprint, face or PIN prompt is open to confirm turning App lock on. */
const turningOnAppLock = state("turningOnAppLock")();
/** The name is saved and the person chooses to create an album or join one. The onboarding machine ends here. */
const choosingCreateOrJoin = state("choosingCreateOrJoin")().final();

/** The person goes to the next card or step. */
const next = event("NEXT")();
/** The person goes back a card or step. */
const back = event("BACK")();
/** The person skips the intro cards. */
const skip = event("SKIP")();
/** The person came from an invite link, so the cards after the first are not for them. The link is kept for the last step. */
const inviteHeld = event("INVITE_HELD")<{ invite: JoinInvite }>();
/** The person types in the name field. */
const editName = event("EDIT_NAME")<{ name: string }>();
/** The person confirms the name they typed. */
const saveProfile = event("SAVE_PROFILE")();
/** The name was saved. */
const saved = event("SAVED")<{ name: string }>();
/** The name could not be saved. */
const saveFailed = event("SAVE_FAILED")<{ message: string }>();
/** The phone reported whether it has a screen lock and whether App lock is on. */
const lockStatusRead = event("LOCK_STATUS_READ")<{ status: LockStatus }>();
/** The shell started asking the phone for its lock status. */
const lockReadStarted = event("LOCK_READ_STARTED")();
/** The lock status could not be read; the App lock offer is skipped. */
const lockReadGaveUp = event("LOCK_READ_GAVE_UP")();
/** The phone's own six words were read, for the card about having no account. */
const ownWordsRead = event("OWN_WORDS_READ")<{ words: string }>();
/** The person taps Enable on "Lock Justus?". */
const turnOnAppLock = event("TURN_ON_APP_LOCK")();
/** The person taps Not now on "Lock Justus?". */
const skipAppLock = event("SKIP_APP_LOCK")();
/** The person confirmed: App lock is on. */
const appLockTurnedOn = event("APP_LOCK_TURNED_ON")();
/** The person cancelled the phone's prompt: App lock stays off. */
const appLockLeftOff = event("APP_LOCK_LEFT_OFF")();
/** The phone's prompt failed: App lock stays off and the person sees why. */
const appLockFailed = event("APP_LOCK_FAILED")<{ message: string }>();

const APP_LOCK_FAILED_MESSAGE = copy("onboarding.couldn_t_turn_on_app");

type OnboardingContext = {
  card: number;
  cardCount: number;
  draftName: string | null;
  pendingName: string | null;
  error: string | null;
  lock: LockStatus | undefined;
  lockPending: boolean;
  /** The invite link opened during the first run, so the last step can open it again after Not now. */
  invite: JoinInvite | undefined;
  /** This phone's six words; the card shows without them until they are read. */
  ownWords: string | undefined;
};

const initialContext: OnboardingContext = {
  card: 0,
  cardCount: INTRO_CARD_COUNT,
  draftName: null,
  pendingName: null,
  error: null,
  lock: undefined,
  lockPending: false,
  invite: undefined,
  ownWords: undefined,
};

/** Where the person's name is saved; the real gateway unless a test or the inspector supplies one. */
export type OnboardingPort = Pick<typeof gateway, "setName" | "lock">;

/** A phone with a screen lock and App lock off is offered App lock; otherwise the person moves on. */
function stateAfterName(context: OnboardingContext) {
  const offer = context.lock?.available === true && context.lock.enabled === false;
  return offer ? offeringAppLock : choosingCreateOrJoin;
}

export const onboardingMachine = machine("onboarding", {
  create: (options: { gateway?: OnboardingPort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [
        next,
        back,
        skip,
        inviteHeld,
        editName,
        saveProfile,
        lockStatusRead,
        lockReadStarted,
        lockReadGaveUp,
        ownWordsRead,
        turnOnAppLock,
        skipAppLock,
      ],
      internal: [saved, saveFailed, appLockTurnedOn, appLockLeftOff, appLockFailed],
      outputs: [nameSeen],
      states: [
        showingIntroCards,
        askingForName,
        savingName,
        waitingForLockStatus,
        offeringAppLock,
        turningOnAppLock,
        choosingCreateOrJoin,
      ],
      initial: showingIntroCards,
      context: initialContext,
      setup: (m) => {
        m.any()
          /** The phone's lock status is remembered in any state; it never moves the person. */
          .on(lockStatusRead, {
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                lock: e.payload.status,
                lockPending: false,
              });
              return {};
            },
          })
          /** The phone's lock status read began; a name saved before it ends waits for it. */
          .on(lockReadStarted, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), lockPending: true });
              return {};
            },
          })
          /** The lock status read failed for good; nothing is pending, so the offer is skipped. */
          .on(lockReadGaveUp, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), lockPending: false });
              return {};
            },
          })
          /** The six words are kept in any state; they never move the person. */
          .on(ownWordsRead, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), ownWords: e.payload.words });
              return {};
            },
          })
          /** An invite link that arrives while the name is saved or App lock is offered is kept too. */
          .on(inviteHeld, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), invite: e.payload.invite });
              return {};
            },
          });
        m.state(showingIntroCards)
          /** Next card; after the last card the name step opens. */
          .on(next, {
            to: [showingIntroCards, askingForName],
            handler: (_e, opts) => {
              const card = opts.context.get().card + 1;
              if (card >= opts.context.get().cardCount) return { state: askingForName };
              opts.context.set({ ...opts.context.get(), card });
              return { state: showingIntroCards };
            },
          })
          /** Previous card; on the first card nothing changes. */
          .on(back, {
            to: [showingIntroCards],
            handler: (_e, opts) => {
              const current = opts.context.get();
              opts.context.set({ ...current, card: Math.max(0, current.card - 1) });
              return { state: showingIntroCards };
            },
          })
          /** Skipping the intro jumps straight to the name step. */
          .on(skip, {
            to: [askingForName],
            handler: () => ({ state: askingForName }),
          })
          /** An invited person has one card: before the first card is left, the other cards are dropped. */
          .on(inviteHeld, {
            to: [showingIntroCards],
            handler: (e, opts) => {
              const current = opts.context.get();
              const cardCount = current.card === 0 ? 1 : current.cardCount;
              opts.context.set({ ...current, cardCount, invite: e.payload.invite });
              return { state: showingIntroCards };
            },
          });
        m.state(askingForName)
          /** Going back from the name step returns to the card the person left from. */
          .on(back, {
            to: [showingIntroCards],
            handler: () => ({ state: showingIntroCards }),
          })
          /** An invite that arrives after Skip, before the first card was left, drops the other cards. */
          .on(inviteHeld, {
            to: [askingForName],
            handler: (e, opts) => {
              const current = opts.context.get();
              const cardCount = current.card === 0 ? 1 : current.cardCount;
              opts.context.set({ ...current, cardCount, invite: e.payload.invite });
              return { state: askingForName };
            },
          })
          /** Typing updates the avatar preview live. */
          .on(editName, {
            to: [askingForName],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), draftName: e.payload.name });
              return { state: askingForName };
            },
          })
          /** Confirming the name starts saving it and clears any earlier error. */
          .on(saveProfile, {
            to: [savingName],
            handler: (_e, opts) => {
              const current = opts.context.get();
              opts.context.set({
                ...current,
                error: null,
                pendingName: (current.draftName ?? "").trim(),
              });
              return { state: savingName };
            },
          });
        m.state(savingName)
          /** The name is saved; an empty name is refused. */
          .effect({
            name: "savingName",
            sends: [saved, saveFailed],
            fn: ({ signal, emit, context }) => {
              const name = context.get().pendingName;
              if (!name) {
                emit(saveFailed.create({ message: copy("onboarding.enter_a_name_to_continue") }));
                return;
              }
              return runInvoke(
                signal,
                () => port.setName(name),
                (result) =>
                  emit(saved.create({ name: (result as { name?: string } | null)?.name ?? name })),
                (message) => emit(saveFailed.create({ message })),
              );
            },
          })
          /** The name is saved; a phone with a screen lock and App lock off is offered App lock, then the person moves on to create or join an album. */
          .on(saved, {
            to: [choosingCreateOrJoin, offeringAppLock, waitingForLockStatus],
            handler: (e, opts) => {
              const current = opts.context.get();
              opts.context.set({ ...current, pendingName: null });
              return {
                state: current.lockPending ? waitingForLockStatus : stateAfterName(current),
                emit: [nameSeen.create({ name: e.payload.name })],
              };
            },
          })
          /** Saving failed or the name was empty: the person stays on the name step and sees why. */
          .on(saveFailed, {
            to: [askingForName],
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                error: e.payload.message,
                pendingName: null,
              });
              return { state: askingForName };
            },
          });
        m.state(waitingForLockStatus)
          /** The read ended with a status: offer App lock or move on. */
          .on(lockStatusRead, {
            to: [choosingCreateOrJoin, offeringAppLock],
            handler: (e, opts) => {
              const current = { ...opts.context.get(), lock: e.payload.status, lockPending: false };
              opts.context.set(current);
              return { state: stateAfterName(current) };
            },
          })
          /** The read ended without a status: skip the offer. */
          .on(lockReadGaveUp, {
            to: [choosingCreateOrJoin],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), lockPending: false });
              return { state: choosingCreateOrJoin };
            },
          });
        m.state(offeringAppLock)
          /** Enable opens the phone's own prompt. */
          .on(turnOnAppLock, {
            to: [turningOnAppLock],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: turningOnAppLock };
            },
          })
          /** Not now moves on without App lock. */
          .on(skipAppLock, {
            to: [choosingCreateOrJoin],
            handler: () => ({ state: choosingCreateOrJoin }),
          });
        m.state(turningOnAppLock)
          /** The phone is asked to turn App lock on; a cancel or a failure leaves it off; a failure says so. */
          .effect({
            name: "turningOnAppLock",
            sends: [appLockTurnedOn, appLockLeftOff, appLockFailed],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.lock.setEnabled(true),
                (result) =>
                  emit(
                    (result as { enabled?: boolean } | null)?.enabled === true
                      ? appLockTurnedOn.create()
                      : appLockLeftOff.create(),
                  ),
                () => emit(appLockFailed.create({ message: APP_LOCK_FAILED_MESSAGE })),
              ),
          })
          /** The person confirmed: App lock is on and they move on. */
          .on(appLockTurnedOn, {
            to: [choosingCreateOrJoin],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), lock: { available: true, enabled: true } });
              return { state: choosingCreateOrJoin };
            },
          })
          /** The prompt failed: back on "Lock Justus?" with the error. */
          .on(appLockFailed, {
            to: [offeringAppLock],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), error: e.payload.message });
              return { state: offeringAppLock };
            },
          })
          /** Cancelled: back on "Lock Justus?". */
          .on(appLockLeftOff, {
            to: [offeringAppLock],
            handler: () => ({ state: offeringAppLock }),
          });
      },
    });
  },
});

export const onboardingActor = onboardingMachine.create();

export type OnboardingActor = ReturnType<typeof onboardingMachine.create>;

/** A saved name goes to folders, which shows it as the person's own. */
export function wireOnboardingToFolders(
  onboarding: OnboardingActor,
  folders: FoldersActor,
): () => void {
  return onboarding.on("output", {
    fn: (e) => {
      if (e.type === nameSeen.type) folders.send(nameSeen.create(e.payload as { name: string }));
    },
  });
}

wireOnboardingToFolders(onboardingActor, foldersActor);

export const onboarding = {
  state: () => nameOf(onboardingActor.snapshot()),
  next: () => onboardingActor.send(next.create()),
  back: () => onboardingActor.send(back.create()),
  skip: () => onboardingActor.send(skip.create()),
  inviteHeld: (invite: JoinInvite) => onboardingActor.send(inviteHeld.create({ invite })),
  editName: (name: string) => onboardingActor.send(editName.create({ name })),
  saveProfile: () => onboardingActor.send(saveProfile.create()),
  lockStatusRead: (status: LockStatus) => onboardingActor.send(lockStatusRead.create({ status })),
  lockReadStarted: () => onboardingActor.send(lockReadStarted.create()),
  lockReadGaveUp: () => onboardingActor.send(lockReadGaveUp.create()),
  ownWordsRead: (words: string) => onboardingActor.send(ownWordsRead.create({ words })),
  turnOnAppLock: () => onboardingActor.send(turnOnAppLock.create()),
  skipAppLock: () => onboardingActor.send(skipAppLock.create()),
};
