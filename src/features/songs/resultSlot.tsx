import { type ReactNode, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

/** undefined: no slot on this page; null: the slot element hasn't mounted yet. */
const ResultSlotContext = createContext<HTMLElement | null | undefined>(undefined);

export const ResultSlotProvider = ResultSlotContext.Provider;

/**
 * Shows a song result in the page's result area (the right-hand column on desktop) rather than
 * where it is declared, keeping its state. Without a slot it renders in place.
 */
export function ResultSlot({ children }: { children: ReactNode }) {
  const slot = useContext(ResultSlotContext);
  if (slot === undefined) return <>{children}</>;
  return slot ? createPortal(children, slot) : null;
}
