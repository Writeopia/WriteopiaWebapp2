import { describe, expect, it } from "vitest";

import {
  type FolderTemplate,
  isValidWorkspaceName,
  previewRows,
  withoutDocument,
  withoutFolder,
  type WorkspaceStructure,
} from "./model";

function folder(name: string, overrides: Partial<FolderTemplate> = {}): FolderTemplate {
  return { name, folders: [], documents: [], ...overrides };
}

const doc = (title: string) => ({ title, blocks: [] });

const structure: WorkspaceStructure = {
  folders: [
    folder("Projects", {
      folders: [folder("Alpha", { documents: [doc("Plan")] })],
      documents: [doc("Roadmap"), doc("Ideas")],
    }),
    folder("Meetings"),
  ],
  documents: [doc("Inbox")],
};

describe("withoutFolder", () => {
  it("removes a top-level folder with everything inside it", () => {
    expect(withoutFolder(structure, [0]).folders.map((f) => f.name)).toEqual(["Meetings"]);
  });

  it("removes a nested folder and keeps its siblings", () => {
    const edited = withoutFolder(structure, [0, 0]);
    expect(edited.folders[0]!.folders).toEqual([]);
    expect(edited.folders[0]!.documents).toHaveLength(2);
    expect(edited.folders[1]).toBe(structure.folders[1]);
  });

  it("leaves the structure as it is for a path that leads nowhere", () => {
    expect(withoutFolder(structure, [])).toBe(structure);
    expect(withoutFolder(structure, [5])).toBe(structure);
    expect(withoutFolder(structure, [0, 3])).toBe(structure);
  });
});

describe("withoutDocument", () => {
  it("removes a document outside any folder", () => {
    expect(withoutDocument(structure, [], 0).documents).toEqual([]);
  });

  it("removes a document of a folder, nested or not", () => {
    expect(withoutDocument(structure, [0], 1).folders[0]!.documents).toEqual([doc("Roadmap")]);
    expect(withoutDocument(structure, [0, 0], 0).folders[0]!.folders[0]!.documents).toEqual([]);
  });

  it("leaves the structure as it is for a place that leads nowhere", () => {
    expect(withoutDocument(structure, [], 4)).toBe(structure);
    expect(withoutDocument(structure, [1], 0)).toBe(structure);
    expect(withoutDocument(structure, [9], 0)).toBe(structure);
  });
});

describe("previewRows", () => {
  it("flattens the tree like the side menu: folder, its folders, then its documents", () => {
    expect(previewRows(structure)).toEqual([
      { title: "Projects", depth: 0, path: [0], document: null },
      { title: "Alpha", depth: 1, path: [0, 0], document: null },
      { title: "Plan", depth: 2, path: [0, 0], document: 0 },
      { title: "Roadmap", depth: 1, path: [0], document: 0 },
      { title: "Ideas", depth: 1, path: [0], document: 1 },
      { title: "Meetings", depth: 0, path: [1], document: null },
      { title: "Inbox", depth: 0, path: [], document: 0 },
    ]);
  });
});

describe("isValidWorkspaceName", () => {
  it("accepts 3 to 30 characters, spaces around aside", () => {
    expect(isValidWorkspaceName("  ab  ")).toBe(false);
    expect(isValidWorkspaceName("abc")).toBe(true);
    expect(isValidWorkspaceName("a".repeat(30))).toBe(true);
    expect(isValidWorkspaceName("a".repeat(31))).toBe(false);
  });
});
