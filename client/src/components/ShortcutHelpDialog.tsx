import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Keyboard } from "lucide-react";

interface ShortcutEntry {
  key: string;
  description: string;
  ctrl?: boolean;
  shift?: boolean;
}

const SHORTCUTS: { section: string; items: ShortcutEntry[] }[] = [
  {
    section: "Global",
    items: [
      { key: "?", description: "Show this help dialog" },
      { key: "n", description: "New recording" },
      { key: "/", description: "Focus search (on Timeline)" },
    ],
  },
  {
    section: "Timeline",
    items: [
      { key: "j", description: "Select next recording" },
      { key: "k", description: "Select previous recording" },
      { key: "Escape", description: "Close selected recording" },
    ],
  },
  {
    section: "Recording Detail",
    items: [
      { key: "Space", description: "Play / pause audio" },
      { key: "s", description: "Save transcript edits", ctrl: true },
    ],
  },
];

function KeyBadge({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center px-2 py-1 rounded border border-border bg-muted text-xs font-mono font-medium shadow-sm min-w-[1.75rem] justify-center">
      {children}
    </kbd>
  );
}

interface ShortcutHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function ShortcutHelpDialog({ open, onClose }: ShortcutHelpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md" aria-label="Keyboard shortcuts reference">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="w-5 h-5" aria-hidden="true" />
            Keyboard Shortcuts
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5 mt-2" role="list" aria-label="Keyboard shortcuts">
          {SHORTCUTS.map((section) => (
            <div key={section.section} role="listitem">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                {section.section}
              </p>
              <div className="space-y-2">
                {section.items.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-4">
                    <span className="text-sm">{item.description}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.ctrl && (
                        <>
                          <KeyBadge>⌘</KeyBadge>
                          <span className="text-muted-foreground text-xs">+</span>
                        </>
                      )}
                      {item.shift && (
                        <>
                          <KeyBadge>⇧</KeyBadge>
                          <span className="text-muted-foreground text-xs">+</span>
                        </>
                      )}
                      <KeyBadge>{item.key === "Space" ? "Space" : item.key === "Escape" ? "Esc" : item.key}</KeyBadge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="text-xs text-muted-foreground mt-4 pt-4 border-t">
          Shortcuts are disabled while typing in text fields.
        </p>
      </DialogContent>
    </Dialog>
  );
}
