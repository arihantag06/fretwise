import { type ReactElement, cloneElement, useId } from 'react';

interface Props {
  text: string;
  /** A single focusable element, e.g. a button. */
  children: ReactElement<{ 'aria-describedby'?: string }>;
  /** Anchor the bubble to the trigger's right edge, for controls near the edge of a column. */
  align?: 'center' | 'end';
}

/** Shows `text` in a bubble above the trigger on hover, and on focus for keyboard and touch. */
export function Tooltip({ text, children, align = 'center' }: Props) {
  const id = useId();
  return (
    <span className={`tip ${align === 'end' ? 'tip-end' : ''}`}>
      {cloneElement(children, { 'aria-describedby': id })}
      <span className="tip-bubble" role="tooltip" id={id}>{text}</span>
    </span>
  );
}
