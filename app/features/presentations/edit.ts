import type { EditedSlide, Slide } from "./api";

/**
 * The edit screen of a presentation (PresentationEditor.kt): its slides as the person is leaving
 * them. A slide of the presentation has its fields; a slide the person added has none yet, only
 * how it should look, and the AI writes it on "Update".
 */
export type EditableSlide =
  | { kind: "kept"; id: string; fields: Slide["fields"] }
  | { kind: "new"; id: string; instruction: string };

export type EditState = {
  slides: EditableSlide[];
  original: EditableSlide[];
  /** The box to describe a new slide, open after a "+": the slide goes after this one (-1: first). */
  addingAfter: number | null;
  /** How many slides were added, for their ids on this screen. */
  added: number;
};

/** The backend's limits (`SlideChanges.MAX_INSTRUCTION_LENGTH`, `PresentationContent.MAX_SLIDES`). */
export const MAX_INSTRUCTION_LENGTH = 1_000;
export const MAX_SLIDES = 40;

export type EditAction =
  | { type: "setText"; slide: number; field: number; text: string }
  | { type: "setInstruction"; slide: number; instruction: string }
  /** The "+" after the slide [after] (-1: before the first). */
  | { type: "askAdd"; after: number }
  | { type: "cancelAdd" }
  | { type: "add"; instruction: string }
  /** The "−": the last slide stays. */
  | { type: "remove"; slide: number }
  /** What "Update" sent with the texts alone is the new original. */
  | { type: "saved"; slides: EditableSlide[] };

export function initialEditState(slides: Slide[]): EditState {
  const editable = slides.map((slide): EditableSlide => ({
    kind: "kept",
    id: slide.id,
    fields: slide.fields,
  }));
  return { slides: editable, original: editable, addingAfter: null, added: 0 };
}

export function editReducer(state: EditState, action: EditAction): EditState {
  switch (action.type) {
    case "setText":
      return changeSlide(state, action.slide, (slide) =>
        slide.kind === "kept"
          ? {
              ...slide,
              fields: slide.fields.map((field, index) =>
                index === action.field ? { ...field, text: action.text } : field,
              ),
            }
          : slide,
      );
    case "setInstruction":
      return changeSlide(state, action.slide, (slide) =>
        slide.kind === "new"
          ? { ...slide, instruction: action.instruction.slice(0, MAX_INSTRUCTION_LENGTH) }
          : slide,
      );
    case "askAdd":
      return { ...state, addingAfter: action.after };
    case "cancelAdd":
      return { ...state, addingAfter: null };
    case "add": {
      if (state.addingAfter === null || state.slides.length >= MAX_SLIDES) return state;
      const added = state.added + 1;
      const slide: EditableSlide = {
        kind: "new",
        id: `new-${added}`,
        instruction: action.instruction.trim().slice(0, MAX_INSTRUCTION_LENGTH),
      };
      const at = Math.min(Math.max(state.addingAfter + 1, 0), state.slides.length);
      return {
        ...state,
        slides: [...state.slides.slice(0, at), slide, ...state.slides.slice(at)],
        addingAfter: null,
        added,
      };
    }
    case "remove": {
      const { slides } = state;
      if (slides.length <= 1 || action.slide < 0 || action.slide >= slides.length) return state;
      const after = state.addingAfter;
      return {
        ...state,
        slides: slides.filter((_, index) => index !== action.slide),
        addingAfter: after !== null && after >= action.slide ? after - 1 : after,
      };
    }
    case "saved":
      return { ...state, original: action.slides };
  }
}

function changeSlide(
  state: EditState,
  index: number,
  change: (slide: EditableSlide) => EditableSlide,
): EditState {
  if (index < 0 || index >= state.slides.length) return state;
  return {
    ...state,
    slides: state.slides.map((slide, each) => (each === index ? change(slide) : slide)),
  };
}

export function hasChanges(state: EditState): boolean {
  return JSON.stringify(state.slides) !== JSON.stringify(state.original);
}

/** Slides added or removed: the AI changes the page. Otherwise only texts, put in without it. */
export function changesSlides(state: EditState): boolean {
  const ids = (slides: EditableSlide[]) => slides.map((slide) => slide.id).join("\n");
  return ids(state.slides) !== ids(state.original);
}

/** The texts as the content endpoint takes them; only for a state without new slides. */
export function toContent(slides: EditableSlide[]): Slide[] {
  return slides.flatMap((slide) =>
    slide.kind === "kept" ? [{ id: slide.id, fields: slide.fields }] : [],
  );
}

/** The slides as the slides endpoint takes them: kept ones by id with their texts, new ones by how they should look. */
export function toEdited(slides: EditableSlide[]): EditedSlide[] {
  return slides.map((slide) =>
    slide.kind === "kept"
      ? { id: slide.id, fields: slide.fields }
      : { instruction: slide.instruction },
  );
}

/** `title` → "Title", `point1` → "Point 1", `sub_title` → "Sub title", `subTitle` → "Sub title". */
export function fieldLabel(key: string): string {
  const words = key
    .replace(/[_-]/g, " ")
    .replace(/(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
