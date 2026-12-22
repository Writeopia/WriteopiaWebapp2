import { create } from "zustand";

import type { Document, Folder } from "~/core/models";
import type { WebPresentation } from "~/features/presentations/api";

import type { MenuEntry } from "./model";

/**
 * The dialog of the menu that is open, if any. Kept outside the screens because the cards,
 * the selection bar and the side tree all open the same dialogs.
 */
export type MenuDialog =
  | { type: "newFolder"; parentId: string }
  | { type: "editFolder"; folder: Folder }
  | { type: "icon"; document: Document }
  | { type: "delete"; entries: MenuEntry[] }
  /** The texts and slides of a presentation the cloud AI made. */
  | { type: "editPresentation"; presentation: WebPresentation }
  /** Asks before making a presentation public ([published]) or private again. */
  | { type: "publishPresentation"; presentation: WebPresentation; published: boolean }
  /** [onMoved] is told the folder the entries are in, once moved and after an undo. */
  | { type: "move"; entries: MenuEntry[]; onMoved?: (folderId: string) => void };

type MenuDialogState = {
  dialog: MenuDialog | null;
  open: (dialog: MenuDialog) => void;
  close: () => void;
};

export const useMenuDialogs = create<MenuDialogState>((set) => ({
  dialog: null,
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
}));
