import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink, Minus, Plus } from "lucide-react";
import {
  type ChangeEvent,
  type Dispatch,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
} from "react";

import { t } from "~/core/i18n";
import { Button, cn, Dialog, Spinner } from "~/core/ui";
import { presentationHref } from "~/features/menu/paths";
import { useWorkspace } from "~/features/workspaces/WorkspaceContext";

import {
  getPresentationContent,
  type Slide,
  updatePresentationContent,
  type WebPresentation,
} from "../api";
import {
  changesSlides,
  type EditAction,
  editReducer,
  type EditState,
  fieldLabel,
  hasChanges,
  initialEditState,
  MAX_INSTRUCTION_LENGTH,
  MAX_SLIDES,
  toContent,
} from "../edit";
import { presentationContentKey, slideChangeKey, usePresentationJobs } from "../jobs";

type PresentationEditDialogProps = {
  presentation: WebPresentation;
  onClose: () => void;
};

/**
 * Edits a presentation the cloud AI made (PresentationEditScreen.kt): one card per slide, a field
 * per text, "+" to add a slide said in words and "−" to remove one. Nothing is sent until
 * "Update", which sends it all at once: texts alone go into the page without the AI; with slides
 * added or removed the AI changes the page in the background and the dialog closes.
 */
export function PresentationEditDialog({ presentation, onClose }: PresentationEditDialogProps) {
  const { workspace } = useWorkspace();
  const aiWorking = usePresentationJobs(
    (state) => state.jobs[slideChangeKey(presentation.id)]?.kind === "running",
  );

  // Read once the AI is done with the page; a change of the slides reads it again when it ends.
  const content = useQuery({
    queryKey: presentationContentKey(workspace.id, presentation.id),
    queryFn: ({ signal }) => getPresentationContent(workspace.id, presentation.id, signal),
    enabled: !aiWorking,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const title = presentation.title.trim() || t("presentationUntitled");
  const slides = !aiWorking && content.isSuccess ? content.data : null;

  if (slides) {
    return (
      <SlidesEditor
        // A new reading (after a change of the slides) starts the editing again.
        key={content.dataUpdatedAt}
        presentation={presentation}
        title={title}
        slides={slides}
        onClose={onClose}
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t("presentationEditTitle")}
      actions={<Button onClick={onClose}>{t("close")}</Button>}
    >
      <p className="-mt-3 mb-4 truncate text-sm text-text-lighter">{title}</p>
      <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
        {aiWorking ? (
          <>
            <Spinner />
            <p>{t("presentationEditAiWorking")}</p>
          </>
        ) : content.isPending ? (
          <>
            <Spinner />
            <p>{t("presentationEditLoading")}</p>
          </>
        ) : content.isError ? (
          <>
            <p role="alert" className="text-error">
              {content.error.message || t("presentationEditLoadFailed")}
            </p>
            <Button variant="secondary" onClick={() => void content.refetch()}>
              {t("retry")}
            </Button>
          </>
        ) : (
          <p>{t("presentationEditNotEditable")}</p>
        )}
      </div>
    </Dialog>
  );
}

type SlidesEditorProps = {
  presentation: WebPresentation;
  title: string;
  slides: Slide[];
  onClose: () => void;
};

function SlidesEditor({ presentation, title, slides, onClose }: SlidesEditorProps) {
  const { workspace } = useWorkspace();
  const startSlideChange = usePresentationJobs((state) => state.startSlideChange);
  // A change of the slides that failed comes back as it was sent, with why it failed.
  const [draft] = useState(() => usePresentationJobs.getState().drafts[presentation.id] ?? null);
  const [state, dispatch] = useReducer(editReducer, slides, (loaded) => {
    const fresh = initialEditState(loaded);
    return draft ? { ...draft.state, original: fresh.original, addingAfter: null } : fresh;
  });
  // Taken once shown; read above without removing it, so a second render still finds it.
  useEffect(() => {
    if (draft) usePresentationJobs.getState().takeDraft(presentation.id);
  }, [draft, presentation.id]);
  const [askDiscard, setAskDiscard] = useState(false);

  const changed = hasChanges(state);
  const slidesChanged = changesSlides(state);

  const updateTexts = useMutation({
    mutationFn: (sent: EditState["slides"]) =>
      updatePresentationContent(workspace.id, presentation.id, toContent(sent)),
    // What was sent is the new original; edits made meanwhile stay as changes.
    onSuccess: (_updated, sent) => dispatch({ type: "saved", slides: sent }),
  });
  const updating = updateTexts.isPending;

  const update = () => {
    if (!changed || updating) return;
    if (slidesChanged) {
      startSlideChange({ workspaceId: workspace.id, presentation, draft: state });
      onClose();
      return;
    }
    updateTexts.mutate(state.slides);
  };

  const close = () => {
    if (updating) return;
    if (changed) setAskDiscard(true);
    else onClose();
  };

  // Typing again after an update hides its result.
  const shownResult = updateTexts.isSuccess && !changed ? updateTexts.data : null;

  return (
    <>
      <Dialog
        open
        onClose={close}
        size="lg"
        title={t("presentationEditTitle")}
        actions={
          <>
            <Button variant="secondary" onClick={close} disabled={updating}>
              {t("close")}
            </Button>
            <Button onClick={update} disabled={!changed} loading={updating}>
              {t("presentationUpdate")}
            </Button>
          </>
        }
      >
        <div className="-mt-3 flex flex-col gap-3">
          <p className="truncate text-sm text-text-lighter">{title}</p>

          {slidesChanged && changed && (
            <p className="text-sm text-text-light">{t("presentationEditSlidesHint")}</p>
          )}
          {updating && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <Spinner size={16} label="" />
              {t("presentationEditUpdatingTexts")}
            </p>
          )}
          {shownResult && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <span className="flex-1">{t("presentationEditUpdated")}</span>
              <a
                href={presentationHref(workspace.id, shownResult)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-link underline"
              >
                <ExternalLink size={14} aria-hidden />
                {t("open")}
              </a>
            </p>
          )}
          {draft && !updateTexts.isSuccess && (
            <p role="alert" className="text-sm text-error">
              {t("presentationEditDraftFailed", { reason: draft.error })}
            </p>
          )}
          {updateTexts.isError && (
            <p role="alert" className="text-sm text-error">
              {updateTexts.error.message || t("presentationEditUpdateFailed")}
            </p>
          )}

          <ol className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto pr-1">
            <AddPlace after={-1} state={state} dispatch={dispatch} disabled={updating} />
            {state.slides.map((slide, index) => (
              <li key={slide.id} className="flex flex-col gap-2">
                <SlideCard index={index} state={state} dispatch={dispatch} disabled={updating} />
                <AddPlace after={index} state={state} dispatch={dispatch} disabled={updating} />
              </li>
            ))}
          </ol>
        </div>
      </Dialog>

      {askDiscard && (
        <Dialog
          open
          onClose={() => setAskDiscard(false)}
          title={t("presentationEditDiscardTitle")}
          actions={
            <>
              <Button variant="secondary" onClick={() => setAskDiscard(false)}>
                {t("presentationEditKeepEditing")}
              </Button>
              <Button variant="danger" onClick={onClose}>
                {t("presentationEditDiscard")}
              </Button>
            </>
          }
        >
          {null}
        </Dialog>
      )}
    </>
  );
}

type SlideProps = {
  index: number;
  state: EditState;
  dispatch: Dispatch<EditAction>;
  disabled: boolean;
};

/** One slide: "Slide N" with its "−", then its texts, or, for a new slide, how it should look. */
function SlideCard({ index, state, dispatch, disabled }: SlideProps) {
  const slide = state.slides[index]!;
  const number = index + 1;

  return (
    <section
      aria-label={t("presentationSlide", { number })}
      className="flex flex-col gap-3 rounded-lg border border-card-border bg-card-bg p-4"
    >
      <div className="flex items-center">
        <h3 className="flex-1 text-sm font-semibold text-accent">
          {slide.kind === "new"
            ? t("presentationSlideNew", { number })
            : t("presentationSlide", { number })}
        </h3>
        {/* A presentation keeps at least one slide. */}
        {state.slides.length > 1 && (
          <button
            type="button"
            aria-label={t("presentationRemoveSlide", { number })}
            title={t("presentationRemoveSlide", { number })}
            disabled={disabled}
            onClick={() => dispatch({ type: "remove", slide: index })}
            className="flex size-8 items-center justify-center rounded-md text-text-lighter hover:bg-options-selector disabled:opacity-40"
          >
            <Minus size={16} aria-hidden />
          </button>
        )}
      </div>
      {slide.kind === "new" ? (
        <>
          <InstructionField
            value={slide.instruction}
            disabled={disabled}
            onChange={(instruction) =>
              dispatch({ type: "setInstruction", slide: index, instruction })
            }
          />
          <p className="text-sm text-text-lighter">{t("presentationSlideNewHint")}</p>
        </>
      ) : (
        slide.fields.map((field, fieldIndex) => (
          <TextArea
            key={field.key}
            label={fieldLabel(field.key)}
            value={field.text}
            disabled={disabled}
            onChange={(event) =>
              dispatch({
                type: "setText",
                slide: index,
                field: fieldIndex,
                text: event.target.value,
              })
            }
          />
        ))
      )}
    </section>
  );
}

type AddPlaceProps = {
  after: number;
  state: EditState;
  dispatch: Dispatch<EditAction>;
  disabled: boolean;
};

/** The "+" after the slide [after], or the box to describe the new slide once it was pressed. */
function AddPlace({ after, state, dispatch, disabled }: AddPlaceProps) {
  if (state.addingAfter === after) {
    return <NewSlideBox after={after} dispatch={dispatch} />;
  }
  if (state.slides.length >= MAX_SLIDES) return null;

  return (
    <div className="flex justify-center">
      <Button
        variant="ghost"
        className="h-8 text-text-light"
        disabled={disabled}
        onClick={() => dispatch({ type: "askAdd", after })}
      >
        <Plus size={14} aria-hidden />
        {t("presentationAddSlideHere")}
      </Button>
    </div>
  );
}

/**
 * Where the "+" was pressed: how the new slide should look. "Add slide" puts it in the list; the
 * AI writes it only on "Update".
 */
function NewSlideBox({ after, dispatch }: { after: number; dispatch: Dispatch<EditAction> }) {
  const [instruction, setInstruction] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => ref.current?.focus(), []);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-accent bg-card-bg p-4">
      <h3 className="text-sm font-semibold text-accent">
        {after < 0
          ? t("presentationNewFirstSlide")
          : t("presentationNewSlideAfter", { number: after + 1 })}
      </h3>
      <InstructionField ref={ref} value={instruction} onChange={setInstruction} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => dispatch({ type: "cancelAdd" })}>
          {t("cancel")}
        </Button>
        <Button onClick={() => dispatch({ type: "add", instruction })}>
          {t("presentationAddSlide")}
        </Button>
      </div>
    </div>
  );
}

type InstructionFieldProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  ref?: React.Ref<HTMLTextAreaElement>;
};

/** How a new slide should look: three lines tall at first, growing with the text. */
function InstructionField({ value, onChange, disabled, ref }: InstructionFieldProps) {
  return (
    <TextArea
      ref={ref}
      label={t("presentationSlideInstruction")}
      placeholder={t("presentationSlideInstructionHint")}
      value={value}
      disabled={disabled}
      maxLength={MAX_INSTRUCTION_LENGTH}
      className="min-h-[5.5rem]"
      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value)}
    />
  );
}

type TextAreaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  ref?: React.Ref<HTMLTextAreaElement>;
};

/** A labelled text field that grows with its text. */
function TextArea({ label, className, ref, ...rest }: TextAreaProps) {
  const id = useId();

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text-light">
        {label}
      </label>
      <textarea
        ref={ref}
        id={id}
        rows={1}
        className={cn(
          "field-sizing-content w-full resize-none rounded-lg border border-card-border bg-card-bg px-3 py-2 text-on-bg placeholder:text-text-lighter",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...rest}
      />
    </div>
  );
}
