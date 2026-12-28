/**
 * What a screen reader hears of the open confirm sheet, from Chromium's accessibility tree:
 * the dialog's name, the text shown in the sheet, and each button's name and description.
 * `spokenNames` reads the same tree for any page.
 */
import type { Page } from "@playwright/test";

/** The parts of a Chromium accessibility node this file reads (CDP Accessibility.AXNode). */
interface AxValue {
  value?: string;
}

interface AxNode {
  nodeId: string;
  ignored: boolean;
  role?: AxValue;
  name?: AxValue;
  description?: AxValue;
  childIds?: string[];
}

export interface SpokenButton {
  name: string;
  description: string;
}

export interface SpokenSheet {
  name: string;
  shown: { text: string };
  buttons: SpokenButton[];
}

export async function spokenSheet(page: Page): Promise<SpokenSheet> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes }: { nodes: AxNode[] } = await cdp.send("Accessibility.getFullAXTree");
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const dialog = nodes.find((n) => !n.ignored && n.role?.value === "dialog");
    const buttons: SpokenButton[] = [];
    function walk(node: AxNode) {
      if (!node.ignored && node.role?.value === "button") {
        buttons.push({ name: node.name?.value ?? "", description: node.description?.value ?? "" });
      }
      for (const id of node.childIds ?? []) {
        const child = byId.get(id);
        if (child) walk(child);
      }
    }
    if (dialog) walk(dialog);
    const text = await page.locator("wa-dialog[open] p").innerText();
    return { name: dialog?.name?.value ?? "", shown: { text }, buttons };
  } finally {
    await cdp.detach();
  }
}

/**
 * The name of every element with this role that a screen reader can reach, "" for one without a name.
 * The case of the role does not matter: Chromium writes some with a capital.
 */
export async function spokenNames(page: Page, role: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes }: { nodes: AxNode[] } = await cdp.send("Accessibility.getFullAXTree");
    const reachable = nodes.filter((node) => {
      return !node.ignored && node.role?.value?.toLowerCase() === role;
    });
    return reachable.map((node) => node.name?.value ?? "");
  } finally {
    await cdp.detach();
  }
}
