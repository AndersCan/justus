import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withPromise, withTimeout } from "@mantaq/sugar";

/** How long one phone may take to make a JPEG before the next one is asked. */
export const MAKER_TIME_MS = 150_000;

export interface MadeOffer {
  /** Whose phone made it. */
  phone: string;
  /** Where the JPEG is in that phone's drive. */
  path: string;
}

/** `refused`: the file is not a clean JPEG of the photo. `lost`: it did not arrive. */
export type OfferCheck = "accepted" | "refused" | "lost";

export interface AskForFormatPort {
  /** Asks one phone, or starts this phone's own converter. The answer comes back as an event. */
  askPhone(phone: string): void;
  /** Fetches the JPEG and checks it. */
  checkFile(offer: MadeOffer): Promise<OfferCheck>;
}

export interface AskForFormatContext {
  /** Phones still to ask, next one first. */
  waiting: readonly string[];
  /** Phones that said they cannot, or sent a bad file: not asked for this photo again. */
  refused: readonly string[];
}

/** One phone was asked for a JPEG and is making it. */
const askingPhone = state("askingPhone")<{ phone: string }>();
/** The JPEG is fetched and checked: a clean picture, without place or camera data. */
const checkingFile = state("checkingFile")<MadeOffer>();
/** Every connected phone was asked and none could. The next one that connects is asked, and after a while one that said later. */
const waitingForPhone = state("waitingForPhone")();
/** The JPEG is on this phone and can be shown. */
const gotJpeg = state("gotJpeg")<MadeOffer>().final();
/** The person closed the photo first. */
const photoClosed = state("photoClosed")().final();

/** A phone says its JPEG is ready. */
const jpegMade = event("jpegMade")<{
  /** @example "ben" */
  phone: string;
  /** @example "/made/beach/1.jpg" */
  path: string;
}>();
/** A phone will not make it. After `no` and `later` it may be asked again, after `cannot` never. */
const phoneRefused = event("phoneRefused")<{
  /** @example "ben" */
  phone: string;
  why: "no" | "cannot" | "later";
}>();
/** A phone that has the original connected. */
const phoneConnected = event("phoneConnected")<{
  /** @example "ben" */
  phone: string;
}>();
/** A phone disconnected. */
const phoneLeft = event("phoneLeft")<{
  /** @example "ben" */
  phone: string;
}>();
/** Some time after a phone said no or later, or took too long: it can be asked again. */
const pauseOver = event("pauseOver")<{
  /** @example "ben" */
  phone: string;
}>();
/** The person closed the photo. */
const closePhoto = event("closePhoto")();

/** The phone took too long. */
const makerTimeOver = event("makerTimeOver")();
/** The JPEG passed the check. */
const fileAccepted = event("fileAccepted")();
/** The JPEG failed the check, so that phone is not asked again. */
const fileRefused = event("fileRefused")();
/** The JPEG did not arrive. */
const fileLost = event("fileLost")();

const CHECK_EVENTS = { accepted: fileAccepted, refused: fileRefused, lost: fileLost };

/** Used when no port is given, as on the flow page: nobody answers by itself, and every JPEG is good. */
const previewPort: AskForFormatPort = {
  askPhone: () => {},
  checkFile: () => Promise.resolve("accepted"),
};

interface ContextCell {
  get(): AskForFormatContext;
  set(next: AskForFormatContext): void;
}

/** Asks the next phone, or waits for one when none is left. */
function askNext(context: ContextCell) {
  const now = context.get();
  const [phone, ...waiting] = now.waiting;
  if (phone === undefined) return { state: waitingForPhone };
  context.set({ ...now, waiting });
  return { state: askingPhone.create({ phone }) };
}

function refuseAndAskNext(context: ContextCell, options: { phone: string }) {
  const now = context.get();
  context.set({ ...now, refused: [...now.refused, options.phone] });
  return askNext(context);
}

/** Puts a phone at the end of the row, once, unless it cannot make the JPEG. */
function addToRow(context: ContextCell, options: { phone: string; asked?: string }): void {
  const { phone, asked } = options;
  const now = context.get();
  const isKnown = [...now.waiting, ...now.refused, asked].includes(phone);
  if (!isKnown) context.set({ ...now, waiting: [...now.waiting, phone] });
}

/** Asks a phone that can be asked now, when none was left before. */
function askNow(context: ContextCell, options: { phone: string }) {
  addToRow(context, options);
  return context.get().waiting.length > 0 ? askNext(context) : {};
}

function takeOffRow(context: ContextCell, options: { phone: string }): void {
  const now = context.get();
  context.set({ ...now, waiting: now.waiting.filter((phone) => phone !== options.phone) });
}

export interface AskForFormatOptions {
  clock: Clock;
  port?: AskForFormatPort;
  /** In the order to ask them, this phone first. Without phones that refused this photo before. */
  phones?: readonly string[];
}

/** One open photo in a format this phone cannot show: one phone at a time is asked for a JPEG of it. */
export const askForFormatMachine = machine("askForFormat", {
  create: (options: AskForFormatOptions) => {
    const { clock, port = previewPort, phones = ["this phone", "ben", "eva"] } = options;
    const [first, ...waiting] = phones;
    const start: AskForFormatContext = { waiting, refused: [] };
    return Actor({
      clock,
      inputs: [jpegMade, phoneRefused, phoneConnected, phoneLeft, pauseOver, closePhoto],
      internal: [makerTimeOver, fileAccepted, fileRefused, fileLost],
      outputs: [],
      states: [askingPhone, checkingFile, waitingForPhone, gotJpeg, photoClosed],
      initial: first === undefined ? waitingForPhone : askingPhone.create({ phone: first }),
      context: start,
      setup: (m) => {
        m.any()
          /** Nobody looks at the photo any more, so no phone is asked again. */
          .on(closePhoto, { to: [photoClosed], handler: () => ({ state: photoClosed }) });
        m.state(askingPhone)
          /** The phone is asked once and has 150 seconds. */
          .effect({
            name: "askPhone",
            sends: [makerTimeOver],
            fn: (input) => {
              port.askPhone(input.state.payload.phone);
              return withTimeout(MAKER_TIME_MS, { input, event: () => makerTimeOver.create() });
            },
          })
          /** The JPEG is ready. One from a phone that is not being asked is ignored. */
          .on(jpegMade, {
            to: [checkingFile],
            handler: (e, { state: at }) =>
              e.payload.phone === at.payload.phone ? { state: checkingFile.create(e.payload) } : {},
          })
          /** The phone will not, so the next one is asked. */
          .on(phoneRefused, {
            to: [askingPhone, waitingForPhone],
            handler: (e, { context, state: at }) => {
              const { phone, why } = e.payload;
              if (phone !== at.payload.phone) return {};
              return why === "cannot" ? refuseAndAskNext(context, { phone }) : askNext(context);
            },
          })
          /** The phone took too long, so the next one is asked. */
          .on(makerTimeOver, {
            to: [askingPhone, waitingForPhone],
            handler: (_e, { context }) => askNext(context),
          })
          /** The asked phone went away, so the next one is asked. Another one leaves the row. */
          .on(phoneLeft, {
            to: [askingPhone, waitingForPhone],
            handler: (e, { context, state: at }) => {
              if (e.payload.phone === at.payload.phone) return askNext(context);
              takeOffRow(context, e.payload);
              return {};
            },
          })
          /** Another phone with the original can be asked after this one. */
          .on(phoneConnected, {
            to: [askingPhone],
            handler: (e, { context, state: at }) => {
              addToRow(context, { phone: e.payload.phone, asked: at.payload.phone });
              return {};
            },
          })
          /** A phone that said later gets another turn after this one. */
          .on(pauseOver, {
            to: [askingPhone],
            handler: (e, { context, state: at }) => {
              addToRow(context, { phone: e.payload.phone, asked: at.payload.phone });
              return {};
            },
          });
        m.state(checkingFile)
          /** The JPEG is fetched from the phone that made it, then checked. */
          .effect({
            name: "checkFile",
            sends: [fileAccepted, fileRefused, fileLost],
            fn: ({ signal, emit, state: at }) =>
              withPromise({
                promise: port.checkFile(at.payload),
                signal,
                emit,
                events: {
                  success: (check) => CHECK_EVENTS[check].create(),
                  error: () => fileLost.create(),
                },
              }),
          })
          /** It is shown as the photo. */
          .on(fileAccepted, {
            to: [gotJpeg],
            handler: (_e, { state: at }) => ({ state: gotJpeg.create(at.payload) }),
          })
          /** It is never shown, and the next phone is asked. */
          .on(fileRefused, {
            to: [askingPhone, waitingForPhone],
            handler: (_e, { context, state: at }) =>
              refuseAndAskNext(context, { phone: at.payload.phone }),
          })
          /** The next phone is asked; this one can be asked again after a while. */
          .on(fileLost, {
            to: [askingPhone, waitingForPhone],
            handler: (_e, { context }) => askNext(context),
          })
          /** A phone that went away leaves the row. The one that made the file shows in the check. */
          .on(phoneLeft, {
            to: [checkingFile],
            handler: (e, { context }) => {
              takeOffRow(context, e.payload);
              return {};
            },
          })
          /** Another phone with the original can be asked if this file is no good. */
          .on(phoneConnected, {
            to: [checkingFile],
            handler: (e, { context, state: at }) => {
              addToRow(context, { phone: e.payload.phone, asked: at.payload.phone });
              return {};
            },
          })
          /** A phone that said later gets another turn after this one. */
          .on(pauseOver, {
            to: [checkingFile],
            handler: (e, { context, state: at }) => {
              addToRow(context, { phone: e.payload.phone, asked: at.payload.phone });
              return {};
            },
          });
        m.state(waitingForPhone)
          /** A phone that did not say it cannot is asked. */
          .on(phoneConnected, {
            to: [askingPhone],
            handler: (e, { context }) => askNow(context, e.payload),
          })
          /** A phone that said no or later is asked again. */
          .on(pauseOver, {
            to: [askingPhone],
            handler: (e, { context }) => askNow(context, e.payload),
          });
      },
    });
  },
});
