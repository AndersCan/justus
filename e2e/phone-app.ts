import type { Page } from "@playwright/test";
import { MessageProtocol } from "@ekrooh/bare/core";

/** What the phone app answers to one call, or a promise that settles once it does. */
type PhoneAnswers = Record<string, (args: unknown) => object | Promise<object>>;

const protocol = new MessageProtocol();

/** The page runs as it does inside the phone apps, and these calls are answered as the app would. Everything else goes to the real worklet. Call it before the first `goto`. */
export async function actAsPhoneApp(page: Page, answers: PhoneAnswers): Promise<void> {
  await page.addInitScript(() => Object.assign(window, { BareShell: true }));
  await page.routeWebSocket(/.*/, (socket) => {
    const worklet = socket.connectToServer();
    socket.onMessage((frame) => {
      const message = typeof frame === "string" ? undefined : protocol.decode(frame);
      const header = message?.header;
      const answer = header?.type === "INVOKE_REQUEST" ? answers[header.event] : undefined;
      if (!message || header?.type !== "INVOKE_REQUEST" || !answer) {
        worklet.send(frame);
        return;
      }
      const { pluginId, event, requestId, args } = header;
      void Promise.resolve(answer(args)).then((result) => {
        const reply = { type: "INVOKE_RESPONSE" as const, pluginId, event, requestId, result };
        socket.send(Buffer.from(protocol.encode(message.type, reply)));
      });
    });
  });
}
