import { describe, expect, it } from "vite-plus/test";
import fixture from "../../fixtures/backend-payloads.json";
import {
  checkClearProgress,
  checkDownloadProgress,
  checkDownloadSpeed,
  checkPhotoChanged,
  checkPhotoResult,
  photoResultSchemas,
} from "./contract";
import { photoSpecs } from "./events";

describe("photo contract", () => {
  it("has a result schema for every invoke spec (and none for the pushes)", () => {
    const pushes: string[] = [
      photoSpecs.changed.name,
      photoSpecs.speed.name,
      photoSpecs.progress.name,
      photoSpecs.clearing.name,
    ];
    const invokes = Object.values(photoSpecs)
      .map((spec) => spec.name)
      .filter((name) => !pushes.includes(name));
    expect(Object.keys(photoResultSchemas).sort()).toEqual(invokes.sort());
  });

  it("accepts a download speed and names a bad field", () => {
    const speed = { folderId: "f", bytesPerSecond: 1, isDone: false };
    expect(checkDownloadSpeed(speed)).toBeNull();
    expect(checkDownloadSpeed({ ...speed, isDone: "no" })).toEqual(
      "photos.speed contract violation: args.isDone: expected boolean, got string",
    );
  });

  it("accepts how far a file is and names a bad field", () => {
    const progress = { folderId: "f", photoId: "p", bytesHere: 1, bytes: 2, next: ["q"] };
    expect(checkDownloadProgress(progress)).toBeNull();
    expect(checkDownloadProgress({ ...progress, next: [1] })).toEqual(
      "photos.progress contract violation: args.next[0]: expected string, got number",
    );
  });

  it("accepts how far a clear is and names a bad field", () => {
    const progress = { folderId: "f", done: 200, total: 450 };
    expect(checkClearProgress(progress)).toBeNull();
    expect(checkClearProgress({ ...progress, total: "all" })).toEqual(
      "photos.clearing contract violation: args.total: expected number, got string",
    );
  });

  it("names a photo state and a kept reason it does not know", () => {
    const [added] = fixture.results["photos.addOriginal"];
    const photo = { ...added.photo, originalState: "lost" };
    expect(checkPhotoResult("photos.addOriginal", { photo })).toContain("photo.originalState");
    const result = { cleared: 0, freedBytes: 0, kept: [{ why: "tired", count: 1 }] };
    expect(checkPhotoResult("photos.clearSpace", result)).toContain("kept[0].why");
  });

  it("accepts the real backend fixture", () => {
    for (const [name, samples] of Object.entries(fixture.results)) {
      for (const sample of samples) expect(checkPhotoResult(name, sample)).toBeNull();
    }
    for (const push of fixture.pushes) expect(checkPhotoChanged(push)).toBeNull();
  });

  it("accepts quiet holders and names a bad lastSeenAt", () => {
    const photo = {
      id: "a",
      url: "u",
      name: "n",
      mime: "m",
      size: 1,
      addedAt: 0,
      member: { key: "k", name: "N" },
    };
    const holders = (lastSeenAt: unknown) => ({
      photos: [
        {
          ...photo,
          holders: {
            kind: "inAlbum",
            here: true,
            previewHere: false,
            others: [{ key: "a", name: "Ada", connected: true, identity: "id-a", color: 3 }],
            yourColor: 0,
            quiet: [
              { key: "b", name: "Ben", connected: false, lastSeenAt, identity: "id-b", color: 1 },
            ],
            unsure: [],
            waiting: [],
            previews: [],
            former: [],
            left: [],
          },
        },
      ],
    });
    expect(checkPhotoResult("photos.list", holders(1))).toBeNull();
    expect(checkPhotoResult("photos.list", holders("x"))).toContain("holders.quiet[0].lastSeenAt");
  });

  it("keeps a photo without a video as it was, and checks a video record when there is one", () => {
    const photo = {
      id: "a",
      url: "u",
      name: "n",
      mime: "m",
      size: 1,
      addedAt: 0,
      member: { key: "k", name: "N" },
    };
    const video = {
      codec: "h264",
      durationMs: 42_000,
      width: 1920,
      height: 1080,
      quality: "default",
    };
    expect(checkPhotoResult("photos.list", { photos: [photo] })).toBeNull();
    expect(checkPhotoResult("photos.list", { photos: [{ ...photo, video }] })).toBeNull();
    expect(checkPhotoResult("photos.list", { photos: [{ ...photo, video: "h264" }] })).toContain(
      "photos[0].video: expected a video record",
    );
    expect(
      checkPhotoResult("photos.list", {
        photos: [{ ...photo, video: { ...video, durationMs: 0 } }],
      }),
    ).toContain("video");
  });

  it("checks the presence on a waiting entry", () => {
    const photo = {
      id: "a",
      url: "u",
      name: "n",
      mime: "m",
      size: 1,
      addedAt: 0,
      member: { key: "k", name: "N" },
    };
    const list = (entry: unknown) => ({
      photos: [
        {
          ...photo,
          holders: {
            kind: "inAlbum",
            here: true,
            previewHere: false,
            others: [],
            quiet: [],
            unsure: [],
            waiting: [entry],
            previews: [],
            former: [],
            left: [],
          },
        },
      ],
    });
    const ben = { key: "b", name: "Ben" };
    expect(checkPhotoResult("photos.list", list({ ...ben, connected: true }))).toBeNull();
    expect(
      checkPhotoResult("photos.list", list({ ...ben, connected: false, lastSeenAt: 5 })),
    ).toBeNull();
    expect(checkPhotoResult("photos.list", list({ ...ben, connected: "yes" }))).toContain(
      "holders.waiting[0].connected",
    );
    expect(checkPhotoResult("photos.list", list(ben))).toContain(
      "holders.waiting[0].connected: missing required field",
    );
  });

  it("accepts removed holders and names a bad kind", () => {
    const photo = {
      id: "a",
      url: "u",
      name: "n",
      mime: "m",
      size: 1,
      addedAt: 0,
      member: { key: "k", name: "N" },
    };
    const list = (holders: unknown) => ({ photos: [{ ...photo, holders }] });
    expect(checkPhotoResult("photos.list", list({ kind: "removed", here: true }))).toBeNull();
    expect(checkPhotoResult("photos.list", list({ kind: "other", here: true }))).toBe(
      'photos.list contract violation: result.photos[0].holders.kind: expected one of inAlbum|removed, got "other"',
    );
    expect(
      checkPhotoResult("photos.list", list({ kind: "inAlbum", here: true, previewHere: false })),
    ).toBe(
      "photos.list contract violation: result.photos[0].holders.others: missing required field",
    );
    expect(checkPhotoResult("photos.list", list(null))).toBe(
      "photos.list contract violation: result.photos[0].holders: expected object, got null",
    );
  });

  it("names the offending field", () => {
    expect(checkPhotoResult("photos.list", { photos: [{ id: "a" }] })).toBe(
      "photos.list contract violation: result.photos[0].url: missing required field",
    );
    expect(
      checkPhotoResult("photos.folders", {
        folders: [],
        archived: [],
        deleted: [],
        activeFolderId: null,
        userName: "Maya",
      }),
    ).toContain("result.activeFolderId: expected string, got null");
    expect(checkPhotoChanged({ cause: "rename" })).toContain("args.cause: expected one of");
    expect(checkPhotoChanged("nope")).toContain("args: expected object, got string");
  });

  it("accepts a role push and names a bad role", () => {
    const role = { from: "member", to: "reader", albumName: "A" };
    expect(checkPhotoChanged({ cause: "role", folderId: "f", role })).toBeNull();
    expect(
      checkPhotoChanged({
        cause: "role",
        folderId: "f",
        role: { ...role, from: "member", to: "creator" },
      }),
    ).toBeNull();
    expect(
      checkPhotoChanged({ cause: "role", folderId: "f", role: { ...role, to: "admin" } }),
    ).toContain("args.role.to");
  });

  it("accepts the ids a person still has to drop and names a bad one", () => {
    const status = (stillToDrop: unknown) => ({
      folder: {
        id: "f",
        name: "A",
        role: "creator",
        shareKey: "s",
        driveKey: "d",
        members: 2,
        addedAt: 1,
      },
      name: "Ada",
      driveKey: "d",
      discoveryKey: "k",
      peers: 0,
      photos: 0,
      members: [{ key: "b", name: "Ben", admin: false, connected: false, stillToDrop }],
      updateNeeded: false,
      peersBehind: [],
    });
    expect(checkPhotoResult("photos.status", status(["p1"]))).toBeNull();
    expect(checkPhotoResult("photos.status", status("p1"))).toContain("members[0].stillToDrop");
  });

  it("accepts linkOff as an ask answer and status", () => {
    expect(checkPhotoChanged({ cause: "ask", code: "c", answer: "linkOff" })).toBeNull();
    const ask = {
      code: "c",
      owner: "o",
      albumName: "a",
      ownerName: "n",
      askedAt: 1,
      status: "linkOff",
    };
    expect(
      checkPhotoResult("photos.folders", {
        folders: [],
        archived: [],
        deleted: [],
        activeFolderId: null,
        userName: "Maya",
        asks: [ask],
      }),
    ).not.toContain("status");
  });

  it("checks the reason a link stopped on pushes and asks", () => {
    expect(
      checkPhotoChanged({ cause: "ask", code: "c", answer: "linkOff", why: "replaced" }),
    ).toBeNull();
    expect(
      checkPhotoChanged({ cause: "ask", code: "c", answer: "linkOff", why: "nope" }),
    ).toContain("args.why");
    const ask = {
      code: "c",
      owner: "o",
      albumName: "a",
      ownerName: "n",
      askedAt: 1,
      status: "linkOff",
      why: "turnedOff",
      closed: true,
    };
    const folders = {
      folders: [],
      archived: [],
      deleted: [],
      activeFolderId: "",
      userName: "Maya",
      asks: [ask],
      offers: [],
    };
    expect(checkPhotoResult("photos.folders", folders)).toBeNull();
    expect(
      checkPhotoResult("photos.folders", { ...folders, asks: [{ ...ask, why: "nope" }] }),
    ).toContain("why");
    expect(
      checkPhotoResult("photos.folders", { ...folders, asks: [{ ...ask, closed: "yes" }] }),
    ).toContain("closed");
  });

  it("checks the optional check code on requests and asks", () => {
    const request = {
      requesterKey: "k",
      requesterName: "n",
      folderId: "f",
      folderName: "Trip",
      shareKey: "s",
      requestedAt: 1,
    };
    expect(checkPhotoResult("photos.requests", { requests: [request], declined: [] })).toBeNull();
    expect(
      checkPhotoResult("photos.requests", {
        requests: [{ ...request, checkCode: "maple river stone" }],
        declined: [],
      }),
    ).toBeNull();
    const ask = {
      code: "c",
      owner: "o",
      albumName: "a",
      ownerName: "n",
      askedAt: 1,
      status: "waiting",
      checkCode: 5,
    };
    expect(
      checkPhotoResult("photos.folders", {
        folders: [],
        archived: [],
        deleted: [],
        activeFolderId: "f",
        userName: "Maya",
        asks: [ask],
      }),
    ).toContain("checkCode");
  });

  it("ignores unknown extra fields", () => {
    expect(checkPhotoResult("photos.setName", { name: "x", extra: 1 })).toBeNull();
  });
});

describe("profile picture calls", () => {
  const jpeg = "data:image/jpeg;base64,/9j/";
  const person = { identity: "id1", keys: ["k1", "k2"], picture: jpeg };

  it("accepts pictures with and without an own picture", () => {
    expect(checkPhotoResult("photos.pictures", { people: [] })).toBeNull();
    expect(checkPhotoResult("photos.pictures", { own: jpeg, people: [person] })).toBeNull();
  });

  it("refuses an own picture that is not a string", () => {
    expect(checkPhotoResult("photos.pictures", { own: 0, people: [] })).toBe(
      "photos.pictures contract violation: result.own: expected string, got number",
    );
  });

  it("refuses a person without keys", () => {
    expect(
      checkPhotoResult("photos.pictures", { people: [{ identity: "id1", picture: jpeg }] }),
    ).toBe("photos.pictures contract violation: result.people[0].keys: missing required field");
  });

  it("refuses a person whose picture is not a string", () => {
    expect(checkPhotoResult("photos.pictures", { people: [{ ...person, picture: 3 }] })).toBe(
      "photos.pictures contract violation: result.people[0].picture: expected string, got number",
    );
  });

  it("accepts setPicture with a picture or with none", () => {
    expect(checkPhotoResult("photos.setPicture", { picture: jpeg })).toBeNull();
    expect(checkPhotoResult("photos.setPicture", {})).toBeNull();
  });

  it("accepts readStaged with a picture and refuses one without", () => {
    expect(checkPhotoResult("photos.readStaged", { picture: jpeg })).toBeNull();
    expect(checkPhotoResult("photos.readStaged", {})).toBe(
      "photos.readStaged contract violation: result.picture: missing required field",
    );
  });

  it("accepts an empty discardStaged result", () => {
    expect(checkPhotoResult("photos.discardStaged", {})).toBeNull();
  });
});

describe("deleted push", () => {
  const deleted = {
    albumName: "Trip",
    photos: [
      { name: "a.jpg", adderName: "Ann", mine: false, deletedBy: "Ann" },
      { name: "b.jpg", adderName: "Bo", mine: true, held: true },
    ],
  };

  it("accepts a deleted push and names a bad field", () => {
    expect(checkPhotoChanged({ cause: "deleted", folderId: "f", deleted })).toBeNull();
    expect(
      checkPhotoChanged({
        cause: "deleted",
        folderId: "f",
        deleted: { ...deleted, photos: [{ name: "a", adderName: "A", mine: "yes" }] },
      }),
    ).toContain("args.deleted.photos[0].mine");
  });

  it("accepts a deleted video or preview, and names one of a wrong type", () => {
    const [photo] = deleted.photos;
    const pushOf = (flags: Record<string, unknown>) => ({
      cause: "deleted",
      folderId: "f",
      deleted: { ...deleted, photos: [{ ...photo, ...flags }] },
    });
    expect(checkPhotoChanged(pushOf({ video: true, preview: true }))).toBeNull();
    expect(checkPhotoChanged(pushOf({ video: "yes" }))).toContain("args.deleted.photos[0].video");
    expect(checkPhotoChanged(pushOf({ preview: 1 }))).toContain("args.deleted.photos[0].preview");
  });
});

describe("dropped push", () => {
  const dropped = { people: [{ key: "k", name: "Ben" }] };

  it("accepts a dropped push and names a bad field", () => {
    expect(checkPhotoChanged({ cause: "dropped", folderId: "f", dropped })).toBeNull();
    expect(
      checkPhotoChanged({ cause: "dropped", folderId: "f", dropped: { ...dropped, people: "x" } }),
    ).toContain("args.dropped.people");
  });
});

describe("invite link maker", () => {
  const link = (madeBy: unknown) => ({ madeAt: 0, endsAt: 1, madeBy });
  const requests = (madeBy: unknown) => ({
    requests: [
      {
        ...fixture.results["photos.requests"].find((r) => r.requests.length > 0)!.requests[0]!,
        link: link(madeBy),
      },
    ],
    declined: [],
  });
  const created = (madeBy: unknown) => {
    const { folder } = fixture.results["photos.createFolder"][0]!;
    return { folder: { ...folder, invite: { ...folder.invite, links: [link(madeBy)] } } };
  };

  it("accepts a maker's name on a request's link and an album's links, and names a bad one", () => {
    expect(checkPhotoResult("photos.requests", requests("Ada"))).toBeNull();
    expect(checkPhotoResult("photos.createFolder", created("Ada"))).toBeNull();
    expect(checkPhotoResult("photos.requests", requests(1))).toContain("link.madeBy");
    expect(checkPhotoResult("photos.createFolder", created(1))).toContain("links[0].madeBy");
  });
});

describe("invite link from before a Remove", () => {
  const created = (beforeRemove: unknown) => {
    const { folder } = fixture.results["photos.createFolder"][0]!;
    const links = [{ madeAt: 0, endsAt: 1, beforeRemove }];
    return { folder: { ...folder, invite: { ...folder.invite, links } } };
  };

  it("accepts the mark on an album's links and names a bad one", () => {
    expect(checkPhotoResult("photos.createFolder", created(true))).toBeNull();
    expect(checkPhotoResult("photos.createFolder", created(1))).toContain("links[0].beforeRemove");
  });
});

describe("declined asks", () => {
  const declined = { folderId: "f", requesterKey: "k", requesterName: "Ben", declinedAt: 1 };

  it("accepts a kept No", () => {
    expect(checkPhotoResult("photos.requests", { requests: [], declined: [declined] })).toBeNull();
    expect(
      checkPhotoResult("photos.requests", {
        requests: [],
        declined: [{ ...declined, linkEnd: 2 }],
      }),
    ).toBeNull();
  });
});

describe("album list identities", () => {
  it("accepts the identities of the other people in an album", () => {
    const folder = fixture.results["photos.createFolder"].at(0)?.folder;
    const withIdentities = { folder: { ...folder, identities: [{ key: "a", identity: "ben" }] } };
    expect(checkPhotoResult("photos.createFolder", withIdentities)).toBeNull();
  });
});

describe("videos first in download all", () => {
  const folder = {
    id: "f1",
    name: "Trip",
    role: "creator",
    shareKey: "s",
    driveKey: "d",
    members: 1,
    addedAt: 1,
  };
  const payload = (listed: object, asks: object[] = []) => ({
    folders: [listed],
    archived: [],
    deleted: [],
    activeFolderId: "f1",
    userName: "Maya",
    asks,
    offers: [],
  });
  const ask = {
    code: "c",
    owner: "o",
    albumName: "a",
    ownerName: "n",
    askedAt: 1,
    status: "waiting",
  };

  it("accepts videos first on a folder's download all, and names a value that is not true", () => {
    const videosFirst = { ...folder, keepAll: { mobileData: false, videosFirst: true } };
    expect(checkPhotoResult("photos.folders", payload(videosFirst))).toBeNull();
    const notTrue = { ...folder, keepAll: { mobileData: false, videosFirst: false } };
    expect(checkPhotoResult("photos.folders", payload(notTrue))).toContain("videosFirst");
  });

  it("accepts videos first on an ask's download all, and names a value that is not true", () => {
    const videosFirst = { ...ask, keepAll: { mobileData: true, videosFirst: true } };
    expect(checkPhotoResult("photos.folders", payload(folder, [videosFirst]))).toBeNull();
    const notTrue = { ...ask, keepAll: { mobileData: true, videosFirst: "yes" } };
    expect(checkPhotoResult("photos.folders", payload(folder, [notTrue]))).toContain("videosFirst");
  });
});
