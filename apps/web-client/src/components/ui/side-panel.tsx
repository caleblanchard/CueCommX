import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";

import { X } from "lucide-react";

import { Button } from "./button.js";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[role="switch"]:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

interface SidePanelProps {
  children: ReactNode;
  footer?: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  open: boolean;
  subtitle?: string;
  title: string;
  widthClassName?: string;
  zIndexClassName?: string;
}

/**
 * Slide-over dialog with a focus trap, Escape-to-close, focus restore, and a
 * labelled close control. Use it for every panel so keyboard and screen-reader
 * behavior stays identical across settings, notices, and chat.
 */
export function SidePanel({
  children,
  footer,
  icon,
  onClose,
  open,
  subtitle,
  title,
  widthClassName = "max-w-lg",
  zIndexClassName = "z-50",
}: SidePanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
      panelRef.current.focus();
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      restoreFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) {
    return null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    if (!focusable || focusable.length === 0) {
      event.preventDefault();
      panelRef.current?.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return (
    <div className={`fixed inset-0 ${zIndexClassName}`}>
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-background/70"
        onClick={onClose}
      />
      <div
        aria-labelledby={subtitle ? `${titleId} ${subtitleId}` : titleId}
        aria-modal="true"
        className={`absolute inset-y-0 right-0 flex w-full ${widthClassName} flex-col border-l border-border bg-background shadow-xl`}
        onKeyDown={handleKeyDown}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {icon ? <span aria-hidden="true">{icon}</span> : null}
            <h2 className="truncate font-semibold" id={titleId}>
              {title}
            </h2>
            {subtitle ? (
              <span className="shrink-0 text-xs text-muted-foreground" id={subtitleId}>
                {subtitle}
              </span>
            ) : null}
          </div>
          <Button
            aria-label={`Close ${title}`}
            onClick={onClose}
            size="sm"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer}
      </div>
    </div>
  );
}
