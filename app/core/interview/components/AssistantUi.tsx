import { ChevronRight, Pencil, Sparkles } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { Button, cn } from "~/core/ui";

import type { InterviewQuestion } from "../model";

/**
 * The pieces every AI interview screen is drawn with (AssistantUi.kt of the Compose app): the
 * card, the header, the typed line, the question with its options, the dots while the AI thinks.
 */

const TYPING_MS_PER_CHARACTER = 18;

/**
 * A card in the middle of the window on a large screen, the whole screen on a phone (no card
 * there). With [fill] the card takes the whole height, so a child with `flex-1` grows into it.
 */
export function AssistantFrame({
  label,
  children,
  top,
  fill = false,
}: {
  label: string;
  children: ReactNode;
  /** Above the card, such as a back link. */
  top?: ReactNode;
  fill?: boolean;
}) {
  return (
    <main
      className={cn(
        "flex flex-col items-center bg-card-bg sm:bg-transparent sm:p-6",
        fill ? "h-full" : "min-h-full",
      )}
    >
      {top && <div className="w-full px-2 pt-2 sm:p-0">{top}</div>}
      <div
        className={cn(
          "flex w-full flex-1 justify-center",
          fill ? "min-h-0 items-stretch" : "items-start sm:items-center",
        )}
      >
        <section
          aria-label={label}
          className={cn(
            "flex w-full max-w-[560px] flex-col gap-6 bg-card-bg p-5 sm:rounded-lg sm:border sm:border-card-border sm:p-8",
            fill ? "min-h-0 sm:my-6" : "sm:my-12",
          )}
        >
          <AssistantHeader eyebrow={label} />
          {children}
        </section>
      </div>
    </main>
  );
}

export function AssistantHeader({ eyebrow }: { eyebrow: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-9 items-center justify-center rounded-full bg-selected-bg text-accent">
        <Sparkles size={18} aria-hidden />
      </span>
      <span className="text-xs font-semibold tracking-wider text-accent uppercase">{eyebrow}</span>
    </div>
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * [text] written out a character at a time, like someone typing; [onDone] once it is all there.
 * Screen readers get the whole text at once, and so does anyone who asked for less motion.
 */
export function TypedText({
  text,
  className,
  onDone,
}: {
  text: string;
  className?: string;
  onDone?: () => void;
}) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? text.length : 0));
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (shown >= text.length) {
      onDoneRef.current?.();
      return;
    }
    const timer = window.setTimeout(() => setShown((count) => count + 1), TYPING_MS_PER_CHARACTER);
    return () => window.clearTimeout(timer);
  }, [shown, text.length]);

  return (
    <h2 className={cn("relative", className)}>
      <span className="sr-only">{text}</span>
      {/* The whole text, invisible, holds the final height so nothing below jumps. */}
      <span aria-hidden className="invisible">
        {text}
      </span>
      <span aria-hidden className="absolute inset-0">
        {text.slice(0, shown)}
      </span>
    </h2>
  );
}

/** Shown once the line above it is typed, fading in. */
export function Revealed({
  visible,
  children,
  className,
}: {
  visible: boolean;
  children: ReactNode;
  className?: string;
}) {
  if (!visible) return null;
  return <div className={cn("wr-reveal flex flex-col gap-3", className)}>{children}</div>;
}

/**
 * A question of the AI: its options, then the free-text option. A question with no options
 * (the presentation assistant's first) shows the text box at once.
 */
export function InterviewAsking({
  question,
  onAnswer,
  describeLabel,
  placeholder,
  sendLabel,
}: {
  question: InterviewQuestion;
  onAnswer: (text: string) => void;
  /** The free-text option. */
  describeLabel: string;
  placeholder: string;
  sendLabel: string;
}) {
  const freeTextOnly = question.options.length === 0;
  const [typed, setTyped] = useState(false);
  const [describing, setDescribing] = useState(freeTextOnly);
  const [description, setDescription] = useState("");

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (description.trim() !== "") onAnswer(description);
  };

  return (
    <>
      <TypedText
        text={question.text}
        className="text-xl font-semibold"
        onDone={() => setTyped(true)}
      />
      <Revealed visible={typed}>
        {question.options.map((option) => (
          <AnswerOption key={option} text={option} onClick={() => onAnswer(option)} />
        ))}
        {!freeTextOnly && (
          <AnswerOption
            text={describeLabel}
            icon={<Pencil size={16} aria-hidden className="text-text-lighter" />}
            selected={describing}
            onClick={() => setDescribing(true)}
          />
        )}
        {describing && (
          <form onSubmit={send} className="flex flex-col gap-3">
            <textarea
              // Opened by the person just now, or the only way to answer: the text goes there.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              rows={freeTextOnly ? 5 : 3}
              aria-label={placeholder}
              placeholder={placeholder}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className={cn(
                "field-sizing-content w-full resize-none rounded-lg border border-card-border bg-card-bg p-3 text-on-bg placeholder:text-text-lighter focus:border-accent focus:outline-none",
                freeTextOnly ? "min-h-32" : "min-h-24",
              )}
            />
            <Button type="submit" disabled={description.trim() === ""}>
              {sendLabel}
            </Button>
          </form>
        )}
      </Revealed>
    </>
  );
}

/** One answer to pick: a bordered row, the accent when chosen. */
export function AnswerOption({
  text,
  onClick,
  icon,
  selected = false,
}: {
  text: string;
  onClick: () => void;
  icon?: ReactNode;
  selected?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected || undefined}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-lg border px-4 py-3 text-left text-sm font-medium transition",
        selected
          ? "border-accent bg-selected-bg"
          : "border-card-border hover:border-text-lighter hover:bg-options-selector",
      )}
    >
      {icon}
      <span className="flex-1">{text}</span>
      <ChevronRight size={16} aria-hidden className="text-text-lighter" />
    </button>
  );
}

/** Three dots rising in turn while the AI works, with what it is doing. */
export function ThinkingDots({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-2">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          aria-hidden
          className="wr-thinking-dot size-2 rounded-full bg-accent"
          style={{ animationDelay: `${index * 160}ms` }}
        />
      ))}
      <span className="ml-1 text-sm text-text-lighter">{label}</span>
    </div>
  );
}

/** Why the AI could not answer, with a way to try again and, optionally, another way out. */
export function InterviewFailed({
  message,
  retryLabel,
  onRetry,
  secondary,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
  secondary?: { label: string; onClick: () => void };
}) {
  return (
    <>
      <p role="alert" className="text-sm text-error">
        {message}
      </p>
      <div className="flex flex-col gap-2">
        <Button onClick={onRetry}>{retryLabel}</Button>
        {secondary && (
          <Button variant="ghost" onClick={secondary.onClick}>
            {secondary.label}
          </Button>
        )}
      </div>
    </>
  );
}
