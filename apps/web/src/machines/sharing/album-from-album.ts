import { gateway } from "../../gateway";
import { newAlbumKind } from "../new-album-kind-machine";
import { askFriend } from "./add-friend-machine";
import {
  albumFromAlbumMachine,
  cancel,
  createAlbum,
  startAlbumFrom,
  togglePerson,
  type AlbumFromAlbumPort,
  type OldAlbum,
} from "./album-from-album-machine";

const port: AlbumFromAlbumPort = {
  async makeAlbum({ name, kind }) {
    const [error, made] = await gateway.createFolder(name, kind);
    if (error) throw error;
    return { albumId: made.folder.id };
  },
  invite({ albumId, person }) {
    const { role, ...friend } = person;
    return askFriend(gateway, { folderId: albumId, friend, role });
  },
};

export const albumFromAlbumActor = albumFromAlbumMachine.create({ port });

export const albumFromAlbum = {
  start(album: OldAlbum) {
    newAlbumKind.forget();
    albumFromAlbumActor.send(startAlbumFrom.create(album));
  },
  toggle: (identity: string) => albumFromAlbumActor.send(togglePerson.create({ identity })),
  create: (name: string) =>
    albumFromAlbumActor.send(createAlbum.create({ name, kind: newAlbumKind.chosen() })),
  cancel: () => albumFromAlbumActor.send(cancel.create()),
};
