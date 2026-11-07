import { type FormEvent, type KeyboardEvent, useLayoutEffect, useRef } from "react";

import styles from "./Composer.module.css";

type ComposerProps = {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
};

export function Composer({ value, disabled, onChange, onSubmit }: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }

    textarea.style.height = "0";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <form className={styles.composer} onSubmit={submit}>
      <label className="sr-only" htmlFor="message">
        Message the local agent
      </label>
      <textarea
        id="message"
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="How can I help you today?"
        rows={1}
        disabled={disabled}
      />
      <button className={styles.sendButton} type="submit" disabled={disabled || !value.trim()} aria-label="Send message" title="Send message">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 5v8a3 3 0 0 1-3 3H5m0 0 4-4m-4 4 4 4" />
        </svg>
      </button>
    </form>
  );
}
