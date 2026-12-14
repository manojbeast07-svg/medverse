// The page is silent: text on screen stays up for its reading time, then whatever follows comes on.
// One thing is read at a time; starting another cancels the one before.

const WORDS_PER_SECOND = 2.6;

/** How long `text` takes to read, in milliseconds. */
export const readingMs = (text: string): number => (text.split(/\s+/).length / WORDS_PER_SECOND) * 1000;

let pending: (() => void) | null = null;

/** Call onDone once `text` has had its reading time, cancelling whatever was waiting before. */
export function afterReading(text: string, onDone?: () => void): void {
  cancelReading();
  if (!onDone) return;
  const timer = setTimeout(() => {
    pending = null;
    onDone();
  }, readingMs(text));
  pending = () => clearTimeout(timer);
}

/** Stop waiting on what was being read. */
export function cancelReading(): void {
  pending?.();
  pending = null;
}
