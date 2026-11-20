import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface DropdownOption<T extends string | number> {
  value: T;
  label: string;
  /** Second line shown under the label in the menu. */
  hint?: string;
}

interface Props<T extends string | number> {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Accessible name, e.g. "Chord types". */
  label: string;
  disabled?: boolean;
  className?: string;
}

const MENU_GAP = 6;
const MENU_MAX_HEIGHT = 320;

/**
 * A select replacement: a button showing the current choice and a menu of options with optional
 * hints. Works with mouse, touch and keyboard (arrows, Home/End, Enter, Escape, typing a letter).
 * The menu is portalled to the body so scrolling columns can't clip it.
 */
export function Dropdown<T extends string | number>({ value, options, onChange, label, disabled, className = '' }: Props<T>) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number }>({ left: 0, width: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const selected = options.findIndex((o) => o.value === value);
  const current = options[selected];

  const openMenu = (index = Math.max(0, selected)) => {
    if (disabled) return;
    setActive(index);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };
  const choose = (index: number) => {
    onChange(options[index].value);
    close();
  };

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const r = buttonRef.current.getBoundingClientRect();
    const below = innerHeight - r.bottom;
    const width = Math.max(r.width, 220);
    const left = Math.min(r.left, innerWidth - width - 8);
    setPlace(below < Math.min(MENU_MAX_HEIGHT, 60 * options.length) && r.top > below
      ? { left, width, bottom: innerHeight - r.top + MENU_GAP }
      : { left, width, top: r.bottom + MENU_GAP });
    menuRef.current?.focus({ preventScroll: true });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) close(false);
    };
    const onMove = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('pointerdown', onPointer);
    addEventListener('scroll', onMove, true);
    addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      removeEventListener('scroll', onMove, true);
      removeEventListener('resize', onMove);
    };
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onButtonKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      openMenu(e.key === 'ArrowUp' ? Math.max(0, selected - 1) : Math.max(0, selected));
    }
  };

  const onMenuKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => setActive((a) => Math.min(last, a + 1)),
      ArrowUp: () => setActive((a) => Math.max(0, a - 1)),
      Home: () => setActive(0),
      End: () => setActive(last),
      Enter: () => choose(active),
      ' ': () => choose(active),
      Escape: () => close(),
      Tab: () => close(false),
    };
    if (keys[e.key]) {
      if (e.key !== 'Tab') e.preventDefault();
      keys[e.key]();
      return;
    }
    if (e.key.length === 1) {
      const match = options.findIndex((o, i) => i > active && o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      const wrap = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (match >= 0 || wrap >= 0) setActive(match >= 0 ? match : wrap);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`dropdown ${open ? 'open' : ''} ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${label}: ${current?.label ?? ''}`}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onButtonKey}
      >
        <span className="dropdown-value">{current?.label}</span>
        <Icon name="chevron" size={18} />
      </button>
      {open && createPortal(
        <ul
          ref={menuRef}
          id={id}
          className="dropdown-menu"
          role="listbox"
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          tabIndex={-1}
          style={{ left: place.left, width: place.width, top: place.top, bottom: place.bottom, maxHeight: MENU_MAX_HEIGHT }}
          onKeyDown={onMenuKey}
        >
          {options.map((o, i) => (
            <li
              key={String(o.value)}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === selected}
              className={`dropdown-option ${i === active ? 'active' : ''}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(i)}
            >
              <span className="dropdown-text">
                <span>{o.label}</span>
                {o.hint && <span className="dropdown-hint">{o.hint}</span>}
              </span>
              {i === selected && <Icon name="check" size={18} />}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </>
  );
}
