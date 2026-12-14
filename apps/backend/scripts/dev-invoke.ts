import { createProtocolMessenger, MessageType } from "@ekrooh/bare/core";
import { createWebSocketTransport } from "@ekrooh/bare/transports";
import type { InvokeRequest } from "@ekrooh/bare/core";
import { devInvokeUrl } from "./env.ts";

/** Dev probe: invoke a justus.photos event over the loopback WS and print the
 * response. Usage: node scripts/dev-invoke.ts <event> [jsonArgs] */

type Outcome<Success> = { ok: true; value: Success } | { ok: false; error: unknown };

function settle<Success>(promise: Promise<Success>): Promise<Outcome<Success>> {
  return promise.then(
    (value): Outcome<Success> => ({ ok: true, value }),
    (error: unknown): Outcome<Success> => ({ ok: false, error }),
  );
}

interface MainOptions {
  argv: string[];
}

async function main(options: MainOptions): Promise<void> {
  const event = options.argv[2] ?? "photos.status";
  const args = options.argv[3] ? JSON.parse(options.argv[3]) : {};

  const transport = createWebSocketTransport(devInvokeUrl);
  const messenger = createProtocolMessenger((request, payload) => {
    transport.send(MessageType.ENVELOPE, request, payload);
  });
  transport.subscribe((message) => messenger.handleIncoming(message.header));

  const header: InvokeRequest = { type: "INVOKE_REQUEST", pluginId: "justus.photos", event, args };
  const outcome = await settle(messenger.invoke(header, undefined, 30_000));
  if (!outcome.ok) {
    const detail = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
    console.log(`INVOKE FAILED: ${detail}`);
    process.exit(1);
  }
  const response = outcome.value;
  const error = response && "error" in response ? response.error : undefined;
  if (error) {
    console.log(`ERROR ${error.code}: ${error.message}`);
    process.exit(1);
  }
  const shown = JSON.stringify(
    response && "result" in response ? response.result : undefined,
    undefined,
    2,
  );
  console.log(shown ?? "null");
  process.exit(0);
}

await main({ argv: process.argv });
