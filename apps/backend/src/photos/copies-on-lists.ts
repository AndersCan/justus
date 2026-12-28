/** Which drives of an album's people hold photos, by the lists on the Admin's drive. */
import type { RegistryFile, ViewersFile } from "../membership/records";

/** A drive that is read as it was at one version. */
export interface DriveCopy {
  key: string;
  name: string;
  keptVersion: number;
}

interface EarlierDrive {
  key: string;
  name: string;
  keptVersion?: number;
}

export interface PeopleLists {
  members: RegistryFile["members"];
  viewers: ViewersFile["viewers"];
}

interface CopyLists extends PeopleLists {
  /** The drives from before the album moved. */
  earlier?: readonly EarlierDrive[];
}

/** The drives read as a copy: of a Collaborator who became a Viewer, and those a moved album kept so. */
export function copiesOnLists(lists: CopyLists): DriveCopy[] {
  const { members, viewers, earlier = [] } = lists;
  const others = earlier.filter(({ key }) => viewers[key] === undefined);
  return [...Object.values(viewers), ...others].flatMap(({ key, name, keptVersion }) => {
    const isCopy = keptVersion !== undefined && members[key] === undefined;
    return isCopy ? [{ key, name, keptVersion }] : [];
  });
}

/** Every drive with photos of somebody on the lists. A Viewer who was no Collaborator has none. */
export function drivesWithPhotos(lists: PeopleLists): string[] {
  const copies = copiesOnLists(lists).map(({ key }) => key);
  return [...Object.keys(lists.members), ...copies];
}
