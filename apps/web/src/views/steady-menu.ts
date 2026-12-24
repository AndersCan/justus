import { type ChildPart, directive } from "lit-html/directive.js";
import { AsyncDirective } from "lit-html/async-directive.js";

type Entries = readonly unknown[];
type DrawEntries = (entries: Entries) => unknown;
type Dropdown = Element & { open?: boolean };

/** Keeps the entries a menu opened with until it has closed. */
class SteadyEntries extends AsyncDirective {
  private dropdown: Dropdown | undefined;
  private shown: Entries = [];
  private latest: Entries = [];
  private draw: DrawEntries = () => undefined;

  render(entries: Entries, draw: DrawEntries): unknown {
    this.latest = entries;
    this.draw = draw;
    if (this.dropdown?.open !== true) this.shown = entries;
    return draw(this.shown);
  }

  override update(part: ChildPart, [entries, draw]: [Entries, DrawEntries]): unknown {
    if (!this.dropdown && part.parentNode instanceof Element) {
      this.dropdown = part.parentNode;
      this.listen();
    }
    return this.render(entries, draw);
  }

  private listen(): void {
    this.dropdown?.addEventListener("wa-after-hide", this.onHidden);
  }

  private readonly onHidden = (): void => {
    this.shown = this.latest;
    this.setValue(this.draw(this.shown));
  };

  protected override disconnected(): void {
    this.dropdown?.removeEventListener("wa-after-hide", this.onHidden);
  }

  protected override reconnected(): void {
    this.listen();
  }
}

const steady = directive(SteadyEntries);

/**
 * The entries of a `wa-dropdown`, as a child of it. One that comes or goes while the menu is open would move
 * the others, and the tap meant for one would land on its neighbour. `draw` still runs on every redraw.
 */
export function steadyEntries<Entry>(
  entries: readonly Entry[],
  draw: (entry: Entry) => unknown,
): unknown {
  return steady(entries, (shown) => shown.map((entry) => draw(entry as Entry)));
}
