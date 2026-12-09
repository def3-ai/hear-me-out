import { useEffect, useCallback } from "react";

export type ShortcutHandler = (e: KeyboardEvent) => void;

export interface Shortcut {
  key: string;
  description: string;
  handler: ShortcutHandler;
  ctrl?: boolean;
  shift?: boolean;
  ignoreInInput?: boolean;
}

function isInputElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    (el as HTMLElement).isContentEditable
  );
}

export function useKeyboardShortcuts(shortcuts: Shortcut[]) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const inInput = isInputElement(document.activeElement);

      for (const shortcut of shortcuts) {
        const keyMatch =
          e.key.toLowerCase() === shortcut.key.toLowerCase();
        const ctrlMatch = shortcut.ctrl ? (e.ctrlKey || e.metaKey) : true;
        const shiftMatch = shortcut.shift ? e.shiftKey : true;

        if (!keyMatch || !ctrlMatch || !shiftMatch) continue;

        if (shortcut.ctrl && !(e.ctrlKey || e.metaKey)) continue;

        if (shortcut.ignoreInInput !== false && inInput) continue;

        e.preventDefault();
        shortcut.handler(e);
        break;
      }
    },
    [shortcuts]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);
}
