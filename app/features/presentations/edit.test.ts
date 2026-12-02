import { describe, expect, it } from "vitest";

import {
  changesSlides,
  editReducer,
  type EditState,
  fieldLabel,
  hasChanges,
  initialEditState,
  MAX_INSTRUCTION_LENGTH,
  MAX_SLIDES,
  toContent,
  toEdited,
} from "./edit";

const slides = [
  { id: "s1", fields: [{ key: "title", text: "Lisbon" }] },
  {
    id: "s2",
    fields: [
      { key: "point1", text: "Trams" },
      { key: "point2", text: "Pastéis" },
    ],
  },
];

const reduce = (state: EditState, ...actions: Parameters<typeof editReducer>[1][]) =>
  actions.reduce(editReducer, state);

describe("the edit state of a presentation", () => {
  it("starts with no changes", () => {
    const state = initialEditState(slides);
    expect(hasChanges(state)).toBe(false);
    expect(changesSlides(state)).toBe(false);
  });

  it("changes a text without changing the slides", () => {
    const state = reduce(initialEditState(slides), {
      type: "setText",
      slide: 1,
      field: 1,
      text: "Custard tarts",
    });

    expect(hasChanges(state)).toBe(true);
    expect(changesSlides(state)).toBe(false);
    expect(toContent(state.slides)[1]?.fields[1]).toEqual({ key: "point2", text: "Custard tarts" });
  });

  it("has no changes once a text is typed back as it was", () => {
    const state = reduce(
      initialEditState(slides),
      { type: "setText", slide: 0, field: 0, text: "Porto" },
      { type: "setText", slide: 0, field: 0, text: "Lisbon" },
    );
    expect(hasChanges(state)).toBe(false);
  });

  it("adds a slide where the + was, sent with how it should look", () => {
    const state = reduce(
      initialEditState(slides),
      { type: "askAdd", after: 0 },
      { type: "add", instruction: "  A map of the city  " },
    );

    expect(state.addingAfter).toBeNull();
    expect(changesSlides(state)).toBe(true);
    expect(toEdited(state.slides)).toEqual([
      { id: "s1", fields: slides[0]!.fields },
      { instruction: "A map of the city" },
      { id: "s2", fields: slides[1]!.fields },
    ]);
  });

  it("adds a first slide, and lets the AI choose when nothing is said", () => {
    const state = reduce(
      initialEditState(slides),
      { type: "askAdd", after: -1 },
      { type: "add", instruction: "" },
    );
    expect(toEdited(state.slides)[0]).toEqual({ instruction: "" });
  });

  it("changes what a new slide should say, within the backend's limit", () => {
    const state = reduce(
      initialEditState(slides),
      { type: "askAdd", after: 1 },
      { type: "add", instruction: "Charts" },
      { type: "setInstruction", slide: 2, instruction: "x".repeat(MAX_INSTRUCTION_LENGTH + 5) },
    );
    expect(state.slides[2]).toMatchObject({ kind: "new" });
    expect(toEdited(state.slides)[2]?.instruction).toHaveLength(MAX_INSTRUCTION_LENGTH);
  });

  it("removes a slide, but never the last one", () => {
    const one = reduce(initialEditState(slides), { type: "remove", slide: 0 });
    expect(toEdited(one.slides).map((slide) => slide.id)).toEqual(["s2"]);
    expect(changesSlides(one)).toBe(true);

    expect(reduce(one, { type: "remove", slide: 0 })).toBe(one);
  });

  it("keeps the open box after its slide when a slide above is removed", () => {
    const state = reduce(
      initialEditState(slides),
      { type: "askAdd", after: 1 },
      { type: "remove", slide: 0 },
    );
    expect(state.addingAfter).toBe(0);
  });

  it("adds no slide past the backend's limit", () => {
    const many = Array.from({ length: MAX_SLIDES }, (_, index) => ({
      id: `s${index}`,
      fields: [],
    }));
    const state = reduce(initialEditState(many), { type: "askAdd", after: 0 });
    expect(reduce(state, { type: "add", instruction: "One more" })).toBe(state);
  });

  it("takes what was sent as the new original", () => {
    const edited = reduce(initialEditState(slides), {
      type: "setText",
      slide: 0,
      field: 0,
      text: "Porto",
    });
    const saved = reduce(edited, { type: "saved", slides: edited.slides });
    expect(hasChanges(saved)).toBe(false);
  });
});

describe("fieldLabel", () => {
  it("names a field from its key, like the other apps", () => {
    expect(fieldLabel("title")).toBe("Title");
    expect(fieldLabel("point1")).toBe("Point 1");
    expect(fieldLabel("sub_title")).toBe("Sub title");
    expect(fieldLabel("subTitle")).toBe("Sub title");
    expect(fieldLabel("quote-author")).toBe("Quote author");
  });
});
