import { defineConfig, presetWind3 } from "unocss";
import { avatarClass, avatarSizeClass } from "#design/components/avatar.ts";
import { presenceDotsItemClass } from "#design/components/presence-dots.ts";
import { requestCardClass } from "#design/components/request-card.ts";
import { errorBannerActionClass, errorBannerClass } from "#design/components/error-banner.ts";
import { iconButtonClass } from "#design/components/icon-button.ts";
import { radioCardsItemClass } from "#design/components/radio-cards.ts";
import { badgeClass } from "#design/components/badge.ts";
import { linkClass } from "#design/components/link.ts";
import { buttonClass } from "#design/components/button.ts";
import { cardClass } from "#design/components/card.ts";
import { sectionHeadingClass } from "#design/components/section-heading.ts";
import { inputClass } from "#design/components/input.ts";
import { sheetClass, sheetScrimClass } from "#design/components/sheet.ts";
import { tabBadgeClass } from "#design/components/tab-badge.ts";
import { tabClass } from "#design/components/tab.ts";
import { tabsClass } from "#design/components/tabs.ts";
import { toastActionClass, toastClass } from "#design/components/toast.ts";
import { designTheme } from "#design/justus/tokens/uno.theme.ts";

/**
 * Views use semantic colours only (`canvas`, `surface`, `fg`, `muted`, `accent`, `danger`), drawn from the
 * RGB variables in src/design/justus/design.css. `trust-*` is for connection state, `*-fg` for status text,
 * `on-fill` for text on solid fills, `brand` for the wordmark dot.
 */
export default defineConfig({
  presets: [presetWind3()],
  content: {
    pipeline: {
      // lit-html templates live in plain .ts files — UnoCSS's default
      // pipeline excludes .ts (it only scans vue/svelte/tsx/html), so the
      // classes would otherwise never be extracted.
      include: [/\.(vue|svelte|[jt]sx|ts|mdx?|astro|elm|php|phtml|marko|html)($|\?)/],
    },
  },
  // `font-sans` is the app's stack (src/tokens.css), not the preset's system one.
  theme: { ...designTheme, fontFamily: { sans: "var(--font-sans)" } },
  shortcuts: {
    "ui-card": cardClass(),
    "ui-card-warning": cardClass({ tone: "warning" }),
    "ui-focus":
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-0",
    // The main button is the coral action fill. Indigo is for what is selected, focus and links.
    "ui-btn-primary": buttonClass({ variant: "action" }),
    "ui-btn-ghost": buttonClass({ variant: "default" }),
    "ui-input": inputClass(),
    // The bottom padding clears the iPhone home bar; placing the sheet is app code.
    // A sheet is a <dialog> filling the screen; its panel sits at the bottom on phones, centred from sm.
    // `--under-keyboard` is set while the on-screen keyboard is open: the sheet's surface goes on for that much below its
    // content, since an iPhone shows what is behind the keyboard's upper edge.
    "ui-sheet-dialog": `fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-transparent p-0 text-fg [&[open]]:flex flex-col items-center backdrop:(${sheetScrimClass()}) max-sm:(box-content pb-[var(--under-keyboard,0px)] scroll-pb-[var(--under-keyboard,0px)])`,
    "ui-sheet": `${sheetClass()} pb-[max(1.25rem,env(safe-area-inset-bottom))] mt-auto sm:mb-auto max-sm:(relative after:(absolute top-full inset-x-0 h-[var(--under-keyboard,0px)] bg-surface shadow-[-1px_0_rgb(var(--line)),1px_0_rgb(var(--line))] content-empty))`,
    // The toast host ignores taps, so each toast takes them back; placing toasts is app code.
    "ui-toast": `${toastClass()} pointer-events-auto`,
    // 44px to tap, in a toast that stays as high as its text needs.
    "ui-toast-action": `${toastActionClass()} !-my-3 min-h-11 min-w-11`,
    "ui-error-banner": errorBannerClass(),
    "ui-error-banner-action": errorBannerActionClass(),
    // An avatar's or dot's background is the person's colour, set by the view.
    "ui-avatar": avatarClass({ fill: "coloured" }),
    "ui-avatar-outline": avatarClass({ fill: "outline" }),
    "ui-avatar-photo": avatarClass({ fill: "photo" }),
    "ui-avatar-sm": avatarSizeClass("sm"),
    "ui-avatar-md": avatarSizeClass("md"),
    "ui-avatar-lg": avatarSizeClass("lg"),
    "ui-presence-dot": presenceDotsItemClass(),
    "ui-presence-dot-none": presenceDotsItemClass("neutral"),
    // White card so the grey secondary buttons show.
    "ui-request-card": requestCardClass("classic"),
    // Large text wraps the tabs, so none is cut.
    "ui-tabs": `${tabsClass()} flex-wrap`,
    // justus animates its own tabs; motion is app code.
    "ui-tab": `${tabClass("unselected")} !min-h-11 transition`,
    "ui-tab-selected": `${tabClass("selected")} !min-h-11 transition`,
    "ui-tab-badge": tabBadgeClass("accent"),
    "ui-icon-btn": iconButtonClass({
      variant: "ghost",
      tone: "neutral",
      size: "md",
      radius: "full",
    }),
    // justus animates its own choice cards; motion is app code.
    "ui-radio-card": `${radioCardsItemClass({ checked: false, size: "sm" })} min-h-11 transition`,
    "ui-radio-card-checked": `${radioCardsItemClass({ checked: true, size: "sm" })} min-h-11 transition`,
    "ui-new": badgeClass({ variant: "solid", tone: "accent", size: "sm", radius: "full" }),
    // A link standing alone gets the 44px tap height; that is app layout.
    "ui-link": `${linkClass({ size: "md", weight: "bold", underline: "always" })} inline-flex min-h-11 items-center`,
    "ui-label": sectionHeadingClass(),
    // The line of a <details> that opens it: 44px with one line of small text.
    "ui-fold": "cursor-pointer select-none py-3.5",
  },
});
