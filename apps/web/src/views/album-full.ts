import { html, nothing, type TemplateResult } from "lit-html";

export type AlbumFullProps = {
  back: TemplateResult;
  title: TemplateResult;
  role?: string;
  /** The button at the title's end. */
  action: TemplateResult | typeof nothing;
  about: TemplateResult;
  problem: TemplateResult;
  requests: TemplateResult;
  invite: TemplateResult;
  members: TemplateResult;
  advanced: TemplateResult;
  sheets: TemplateResult;
};

function roleBadge(role: string | undefined): TemplateResult | typeof nothing {
  if (role === undefined) return nothing;
  return html`<span class="rounded-full bg-subtle px-2.5 py-1 text-xs font-semibold text-fg"
    >${role}</span
  >`;
}

/** The People page's frame: back link, title row with one button, then each section in order. */
export function renderAlbumFull(props: AlbumFullProps): TemplateResult {
  return html`<div class="flex flex-col gap-5 max-w-2xl">
    <div class="-mb-4 max-w-full self-start">${props.back}</div>
    <div class="flex items-start justify-between gap-3">
      <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
        <h1
          class="line-clamp-2 min-w-0 text-2xl font-semibold tracking-tight text-fg outline-none [overflow-wrap:anywhere]"
          tabindex="-1"
        >
          ${props.title}
        </h1>
        ${roleBadge(props.role)}
      </div>
      <div class="flex shrink-0 items-center">${props.action}</div>
    </div>
    <div class="contents">${props.about}</div>
    <div class="contents">${props.problem}</div>
    <div class="contents">${props.requests}</div>
    <div class="contents">${props.members}</div>
    <div class="contents">${props.invite}</div>
    <div class="contents">${props.advanced}</div>
    <div class="contents">${props.sheets}</div>
  </div>`;
}
