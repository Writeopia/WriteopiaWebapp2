import type { ReactNode } from "react";

import type { StoryStep } from "~/core/models";

import { depthIndent } from "../state/blocks";

/**
 * A block moved to the right by its depth, as a whole: bullets and checkboxes move with
 * its text.
 */
export function IndentedBlock({
  block,
  children,
}: {
  block: Pick<StoryStep, "depth">;
  children: ReactNode;
}) {
  const indent = depthIndent(block);
  // Always the same wrapper, so a change of depth never remounts (and unfocuses) the block.
  return <div style={indent ? { marginLeft: indent } : undefined}>{children}</div>;
}
