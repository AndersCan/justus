/** Boot config for the dev scripts: reads the environment once, at startup. */
export const devInvokeUrl = process.env.JUSTUS_WS_URL ?? "ws://localhost:8080";
