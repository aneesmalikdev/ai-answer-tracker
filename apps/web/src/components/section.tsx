import type { CSSProperties, ReactNode } from 'react';

/**
 * A card: a title, the question it answers, and its content. Tables and
 * reading blocks sit inside.
 */
export function Section({
  title,
  description,
  id,
  children,
  style,
}: {
  title: ReactNode;
  /** One or two sentences under the title. */
  description?: ReactNode;
  /** For a link to this card. */
  id?: string;
  children?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section className="sec" id={id} style={style}>
      <h2 className="h2">{title}</h2>
      {description ? <p className="q">{description}</p> : null}
      {children}
    </section>
  );
}

/** A heading inside a card. */
export function Subheading({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <h3 className="h3" style={style}>
      {children}
    </h3>
  );
}
