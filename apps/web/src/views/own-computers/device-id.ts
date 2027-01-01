import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { deviceIdsActor } from "../../machines/device-ids/device-ids";
import { idIn } from "../../machines/device-ids/device-ids-machine";
import { friendsActor } from "../../machines/friends-machine";
import { spinner } from "../download-card";

export interface IdLinesOptions {
  /** Whose ID it is. */
  label: TemplateResult;
  /** What to compare it with. */
  how?: TemplateResult;
  /** It stands under another ID, which is the one to look at. */
  isSecond?: boolean;
}

/** An ID as a person's sheet shows it. */
export function idLines(id: string, options: IdLinesOptions): TemplateResult {
  const { label, how, isSecond } = options;
  const tone = isSecond ? "text-sm text-muted" : "text-lg font-semibold text-fg";
  const compare = how ? html`<p class="mt-1 text-sm text-muted">${how}</p>` : nothing;
  return html`<div class="mt-4" data-device-id>
    <p class="text-sm font-medium text-fg [overflow-wrap:anywhere]">${label}</p>
    <p class="mt-1 select-text break-words ${tone}" data-id-words>${id}</p>
    ${compare}
  </div>`;
}

/** While an ID that has to be compared is read. */
export function idWait(options: Pick<IdLinesOptions, "label">): TemplateResult {
  return html`<div class="mt-4" role="status" data-id-wait>
    <p class="text-sm font-medium text-fg">${options.label}</p>
    <p class="mt-1 flex h-7 items-center" aria-hidden="true">${spinner()}</p>
  </div>`;
}

interface DeviceIdOptions extends IdLinesOptions {
  identity: string;
}

/** The ID of another phone or computer; nothing until it was read. */
export function deviceId(options: DeviceIdOptions): TemplateResult {
  const lines = watch(deviceIdsActor, ({ context }) => {
    const id = idIn(context, options);
    return id === undefined ? nothing : idLines(id, options);
  });
  return html`${lines}`;
}

/** The ID of the device this runs on; nothing until it was read. */
export function ownDeviceId(options: IdLinesOptions): TemplateResult {
  const lines = watch(friendsActor, ({ context: { ownId } }) => {
    return ownId === undefined ? nothing : idLines(ownId, options);
  });
  return html`${lines}`;
}
