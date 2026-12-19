import { Actor, event, machine, state } from "@mantaq/core";
import type { FlagReason } from "@justus/core";
import { gateway } from "../gateway";
import { runInvoke } from "./actor-utils";

/**
 * Report a photo (or a folder's photos) to the folder's admins.
 * One report is sent at a time; the app is told whether it went through.
 */

export type ReportPort = Pick<typeof gateway, "report">;

/** What the person chose to report and why. */
export type ReportInput = {
  folderId: string;
  about: { driveKey: string; photoId?: string };
  reason: FlagReason;
  note?: string;
};

/** Nothing is being sent; a report can be made. */
const reportIdle = state("reportIdle")();
/** A report is being sent; further reports wait. */
const sending = state("sending")<ReportInput>();

/** The person confirmed a report. */
const reportRequest = event("REPORT")<ReportInput>();
/** The report was accepted by the folder. */
const sent = event("REPORT_SENT")();
/** The report could not be sent. */
const sendFailed = event("REPORT_SEND_FAILED")<{ message: string }>();

/** The report went through. */
const reported = event("REPORTED")();
/** The report did not go through, so the app can say so. */
const reportFailed = event("REPORT_FAILED")<{ message: string }>();

/** The report port is injected so tests and the flow inspector can drive the machine. */
export const reportMachine = machine("report", {
  create: (options: { port?: ReportPort }) => {
    const { port = gateway } = options;
    return Actor({
      inputs: [reportRequest],
      internal: [sent, sendFailed],
      outputs: [reported, reportFailed],
      states: [reportIdle, sending],
      initial: reportIdle,
      context: {},
      setup: (m) => {
        /** A report is sent to the folder; the sending state starts. */
        m.state(reportIdle).on(reportRequest, {
          to: [sending],
          handler: (e) => ({ state: sending.create(e.payload) }),
        });
        m.state(sending)
          /** The report is sent to the folder; if that fails, nothing is recorded. */
          .effect({
            name: "sendingReport",
            sends: [sent, sendFailed],
            fn: ({ signal, emit, state: current }) =>
              runInvoke(
                signal,
                () => port.report(current.payload),
                () => emit(sent.create()),
                (message) => emit(sendFailed.create({ message })),
              ),
          })
          /** The folder has the report; the app is told it went through. */
          .on(sent, {
            to: [reportIdle],
            handler: () => ({ state: reportIdle, emit: [reported.create()] }),
          })
          /** Sending failed: the app is told the report did not go through. */
          .on(sendFailed, {
            to: [reportIdle],
            handler: (e) => ({
              state: reportIdle,
              emit: [reportFailed.create({ message: e.payload.message })],
            }),
          });
      },
    });
  },
});

export const reportActor = reportMachine.create({});

export const report = {
  send(input: ReportInput): void {
    reportActor.send(reportRequest.create(input));
  },
};
