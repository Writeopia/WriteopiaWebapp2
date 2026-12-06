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
  return indent ? <div style={{ marginLeft: indent }}>{children}</div> : children;
}
