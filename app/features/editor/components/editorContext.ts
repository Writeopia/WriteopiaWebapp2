import { createContext, type ReactNode, useContext } from "react";

import type { Block, Caret } from "../state/types";

/** What the blocks ask of the editor around them: the work that needs the backend or a dialog. */
export type EditorActions = {
  /**
   * Uploads pictures and videos and adds them as image and video blocks after the block with
   * [afterId].
   */
  insertMedia: (files: File[], afterId?: string | null) => void;
  /** Asks for the address of a link on [caret], the selected text. */
  openLinkDialog: (caret: Caret) => void;
  /** Writes a new document next to this one and adds a link to it. */
  addPage: () => void;
  openDocument: (documentId: string) => void;
  /** Opens the command field of the AI, about the selected blocks. */
  askAi: () => void;
  /** The element that takes the keys while blocks are selected. */
  focusCanvas: () => void;
  /**
   * Sends the edits not saved yet, and those made meanwhile: true once the backend has them all,
   * false when saving failed and edits are still only here.
   */
  saveNow: () => Promise<boolean>;
};

export const EditorActionsContext = createContext<EditorActions | null>(null);

export function useEditorActions(): EditorActions {
  const actions = useContext(EditorActionsContext);
  if (!actions) throw new Error("useEditorActions is used outside of an editor");
  return actions;
}

/**
 * What the screen around the editor draws around the title: the header, the icon, the tags.
 * Without one the title is drawn alone.
 */
export type TitleFrame = (props: {
  block: Block;
  readOnly: boolean;
  children: ReactNode;
}) => ReactNode;

export const TitleFrameContext = createContext<TitleFrame | null>(null);
