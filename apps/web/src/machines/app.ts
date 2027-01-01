import { machine } from "@mantaq/core";
import { appLockMachine } from "./app-lock-machine";
import { blocksMachine } from "./blocks-machine";
import { answerFriendLinkMachine } from "./friend-link/answer-friend-link-machine";
import { shareFriendLinkMachine } from "./friend-link/share-friend-link-machine";
import { bringCodeMachine } from "./own-computer/bring-code-machine";
import { computersWatchMachine } from "./computer-saving/computers-watch-machine";
import { savingFileMachine } from "./computer-saving/saving-file-machine";
import { deviceIdsMachine } from "./device-ids/device-ids-machine";
import { ownComputersMachine } from "./own-computer/own-computers-machine";
import { phonePlaceMachine } from "./own-computer/phone-place-machine";
import { shownCodeMachine } from "./own-computer/shown-code-machine";
import { deletedPhotosMachine } from "./deleted-photos/deleted-photos-machine";
import { flagsMachine } from "./flags-machine";
import { foldersMachine, wireFoldersToSync } from "./folders-machine";
import { friendsMachine } from "./friends-machine";
import { galleryMachine } from "./gallery-machine";
import { lightboxMachine } from "./lightbox-machine";
import { kidModeMachine } from "./kid-mode-machine";
import { downloadProgressMachine } from "./download-progress-machine";
import { downloadSpeedMachine } from "./download-speed-machine";
import { logsMachine } from "./logs-machine";
import { onboardingMachine, wireOnboardingToFolders } from "./onboarding-machine";
import { peersMachine } from "./peers/peers-machine";
import { supportMachine } from "./support/support-machine";
import { peopleMachine } from "./people-machine";
import { picturesMachine } from "./pictures-machine";
import { newAlbumKindMachine } from "./new-album-kind-machine";
import { prefsMachine } from "./prefs-machine";
import { presenceClockMachine, wirePresenceClock } from "./presence-clock-machine";
import { reportMachine } from "./report-machine";
import { refreshEverything } from "./refresh-everything";
import { refreshMachine } from "./refresh-machine";
import { requestsMachine } from "./requests-machine";
import { routerMachine } from "./router-machine";
import { copyPhotosMachine } from "./copy-photos/copy-photos-machine";
import { sharePhotosMachine } from "./share-photos/share-photos-machine";
import { comparePhotoMachine } from "./compare-photo-machine";
import { seenMachine } from "./seen-machine";
import { sharedPhotosMachine } from "./shared-photos-machine";
import { addFriendMachine } from "./sharing/add-friend-machine";
import { albumFromAlbumMachine } from "./sharing/album-from-album-machine";
import { friendOfferMachine } from "./sharing/friend-offer-machine";
import { inviteLinkMachine } from "./sharing/invite-link-machine";
import { joinRequestMachine } from "./sharing/join-request-machine";
import { wireAsksToJoin } from "./sharing/join-request";
import { storageMachine } from "./storage/storage-machine";
import { syncMachine } from "./sync-machine";
import { addVideoMachine } from "./video/add-video-machine";
import { photoAddMachine, wirePhotoAddToGallery } from "./photo-add-machine";
import { wireAddVideoToFolders, wireAddVideoToPhotoAdd } from "./video/wire-add-video";

/** Every machine in the app, wired as the app wires them, so one board draws the whole app.
 * The router is the root; the others sit beside it by name. */
export const justusMachine = machine("justus", {
  create: ({ clock }) => {
    const folders = foldersMachine.create();
    const sync = syncMachine.create();
    const onboarding = onboardingMachine.create();
    const requests = requestsMachine.create();
    const join = joinRequestMachine.create({ clock });
    const gallery = galleryMachine.create();
    const presenceClock = presenceClockMachine.create({ clock });
    wireOnboardingToFolders(onboarding, folders);
    wireFoldersToSync(folders, sync);
    wirePresenceClock(presenceClock, { sync, gallery, folders });
    wireAsksToJoin(folders, join);
    const addVideo = addVideoMachine.create({ clock });
    const photoAdd = photoAddMachine.create({
      photosNow: () => gallery.snapshot().context.photos,
    });
    wirePhotoAddToGallery(photoAdd, gallery);
    wireAddVideoToPhotoAdd(addVideo, photoAdd);
    wireAddVideoToFolders(addVideo, folders);
    return {
      actor: routerMachine.create(),
      appLock: appLockMachine.create(),
      folders,
      blocks: blocksMachine.create({}),
      flags: flagsMachine.create({}),
      report: reportMachine.create({}),
      friends: friendsMachine.create(),
      gallery,
      photoAdd,
      kidMode: kidModeMachine.create({ clock }),
      lightbox: lightboxMachine.create(),
      logs: logsMachine.create(),
      onboarding,
      people: peopleMachine.create(),
      peers: peersMachine.create({ clock }),
      support: supportMachine.create({}),
      pictures: picturesMachine.create(),
      prefs: prefsMachine.create(),
      newAlbumKind: newAlbumKindMachine.create(),
      presenceClock,
      downloadProgress: downloadProgressMachine.create({ clock }),
      downloadSpeed: downloadSpeedMachine.create({ clock }),
      seen: seenMachine.create({}),
      sharedPhotos: sharedPhotosMachine.create({}),
      listRefresh: refreshMachine.create({
        clock,
        refreshAll: (signal) => refreshEverything({ gallery, sync, folders, requests }, signal),
      }),
      requests,
      sync,
      addFriend: addFriendMachine.create(),
      albumFromAlbum: albumFromAlbumMachine.create({}),
      shareFriendLink: shareFriendLinkMachine.create({}),
      answerFriendLink: answerFriendLinkMachine.create({}),
      ownComputers: ownComputersMachine.create({}),
      deviceIds: deviceIdsMachine.create({}),
      bringCode: bringCodeMachine.create({ clock }),
      shownCode: shownCodeMachine.create({}),
      computersWatch: computersWatchMachine.create({ clock }),
      savingFile: savingFileMachine.create({ clock }),
      phonePlace: phonePlaceMachine.create({}),
      deletedPhotos: deletedPhotosMachine.create({}),
      friendOffer: friendOfferMachine.create({ clock }),
      inviteLink: inviteLinkMachine.create({ clock }),
      join,
      addVideo,
      copyPhotos: copyPhotosMachine.create({}),
      sharePhotos: sharePhotosMachine.create({ clock }),
      comparePhoto: comparePhotoMachine.create(),
      storage: storageMachine.create({}),
    };
  },
});
