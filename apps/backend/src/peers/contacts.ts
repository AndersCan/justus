/** Somebody in one of this phone's albums, once per album; or a computer of this person, once, with an empty `album`. */
export interface Contact {
  /** Whose they are: their identity, or the key of their drive while no phone of theirs said who it is. */
  id: string;
  /** The identity key of their phone. */
  identity?: string;
  /** The phone they had when this phone last read their files. It changes each time their app starts. */
  peerKey?: string;
  /** Where their phone announces itself for this album, known to the people in it only. */
  topic: string;
  /** Set when `topic` is an invite's: everyone else who opened the invite is found there too. */
  isInvite?: true;
  isOwnComputer?: true;
  /** With `isOwnComputer`: it is a phone that was added as one. */
  isPhone?: true | undefined;
  name: string;
  album: string;
}

/** Somebody, once, with every album they share with this phone. */
export interface Person {
  id: string;
  name: string;
  albums: string[];
  isOwnComputer?: true;
  /** With `isOwnComputer`: it is a phone that was added as one. */
  isPhone?: true | undefined;
  /** The identity of each phone of theirs: after a new phone, an album can still list the old one. */
  identities: string[];
  peerKeys: string[];
  /** Where only their phones announce themselves. */
  topics: string[];
  /** Where their phone and those of others announce themselves. */
  inviteTopics: string[];
  /** The topics that are asked: one for each phone of theirs, as any of its topics leads to it. */
  lookTopics: string[];
}

/**
 * One person per `id`: this person's computers first, then by name, somebody without a name last. The contact that knows their identity names them; the
 * others name them when it has no name.
 */
export function peopleOf(contacts: readonly Contact[]): Person[] {
  const groups = new Map<string, Contact[]>();
  for (const contact of contacts) {
    const group = groups.get(contact.id);
    if (group) group.push(contact);
    else groups.set(contact.id, [contact]);
  }
  const people: Person[] = [];
  for (const [id, group] of groups) people.push(personOf(id, { group }));
  return people.sort(peopleOfCompare);
}

interface PersonOfOptions {
  /** Every contact with that id, at least one. */
  group: readonly Contact[];
}

function personOf(id: string, options: PersonOfOptions): Person {
  const { group } = options;
  const first = group.find((contact) => contact.identity !== undefined) ?? group[0];
  const named = first.name === "" ? group.find((contact) => contact.name !== "") : first;
  const albums = new Set<string>();
  const identities = new Set<string>();
  const peerKeys = new Set<string>();
  const topics = new Set<string>();
  const inviteTopics = new Set<string>();
  const topicOfPhone = new Map<string, string>();
  for (const contact of group) {
    const { album, identity, peerKey, topic, isInvite = false } = contact;
    if (album !== "") albums.add(album);
    if (identity !== undefined) identities.add(identity);
    if (peerKey !== undefined) peerKeys.add(peerKey);
    if (isInvite) {
      inviteTopics.add(topic);
      continue;
    }
    topics.add(topic);
    const phone = identity ?? "";
    if (!topicOfPhone.has(phone)) topicOfPhone.set(phone, topic);
  }
  // An album that does not know whose the phone is adds no phone to those the others know.
  if (topicOfPhone.size > 1) topicOfPhone.delete("");
  const ownTopics = [...topicOfPhone.values()];
  return {
    id,
    name: named?.name ?? "",
    albums: [...albums].sort((one, other) => one.localeCompare(other)),
    identities: [...identities],
    peerKeys: [...peerKeys],
    topics: [...topics],
    inviteTopics: [...inviteTopics],
    lookTopics: ownTopics.length > 0 ? ownTopics : [...inviteTopics].slice(0, 1),
    ...(group.some((contact) => contact.isOwnComputer) && { isOwnComputer: true }),
    ...(group.some((contact) => contact.isPhone) && { isPhone: true }),
  };
}

/** Own computers first, then named people, by name; equal names by id. */
function peopleOfCompare(left: Person, right: Person): number {
  if (left.isOwnComputer !== right.isOwnComputer) return left.isOwnComputer ? -1 : 1;
  if (left.name === "" && right.name !== "") return 1;
  if (left.name !== "" && right.name === "") return -1;
  return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
}
