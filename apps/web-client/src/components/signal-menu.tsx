import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { Check, Phone, Timer } from "lucide-react";

import { Button } from "./ui/button.js";

export type SignalType = "call" | "standby" | "go";

const SIGNAL_ITEMS: Array<{
  className: string;
  icon: typeof Phone;
  label: string;
  type: SignalType;
}> = [
  { className: "text-danger", icon: Phone, label: "Call", type: "call" },
  { className: "text-warning", icon: Timer, label: "Standby", type: "standby" },
  { className: "text-success", icon: Check, label: "Go", type: "go" },
];

interface SignalMenuProps {
  channelName: string;
  disabled: boolean;
  onSelect: (type: SignalType) => void;
}

/**
 * Channel signal disclosure. Owns its open state, expands with the standard
 * menu contract, closes on Escape / outside pointer / Tab, and returns focus
 * to the trigger.
 */
export function SignalMenu({ channelName, disabled, onSelect }: SignalMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: PointerEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }, [open]);

  function closeAndReturnFocus(): void {
    setOpen(false);
    containerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }

  function moveFocus(direction: 1 | -1): void {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) {
      return;
    }
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = index === -1 ? 0 : (index + direction + items.length) % items.length;
    items[next]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!open) {
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAndReturnFocus();
      return;
    }

    if (event.key === "Tab") {
      containerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(-1);
    }
  }

  return (
    <div className="relative ml-auto" onKeyDown={handleKeyDown} ref={containerRef}>
      <Button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Signal ${channelName}`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        size="sm"
        type="button"
        variant="ghost"
      >
        Signal
      </Button>
      {open ? (
        <div
          className="absolute right-0 z-20 mt-1 flex w-36 flex-col gap-1 rounded-xl border border-border bg-card p-2 shadow-lg"
          id={menuId}
          ref={menuRef}
          role="menu"
        >
          {SIGNAL_ITEMS.map(({ className, icon: Icon, label, type }) => (
            <Button
              className={`justify-start ${className}`}
              key={type}
              onClick={() => {
                onSelect(type);
                closeAndReturnFocus();
              }}
              role="menuitem"
              size="sm"
              type="button"
              variant="ghost"
            >
              <Icon aria-hidden="true" className="h-3.5 w-3.5" />
              {label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
