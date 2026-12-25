// A box that is closed until somebody opens it: for what few people need, like a technical log. Its content is made only while it is open.
import { useState, type ReactNode } from 'react';

/** `start`: open from the beginning, or from when something in it asks for it; a text, like what is wrong in it, asks for itself. `id`: for a link or a menu that leads to it. */
export function Fold({ title, sub, id, start = false, children }: { title: string; sub?: ReactNode; id?: string; start?: boolean | string; children: ReactNode }) {
  const [open, setOpen] = useState(!!start), [was, setWas] = useState(start);
  if (was !== start) { setWas(start); if (start) setOpen(true); }
  return (
    <details className="box" id={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><span>{title}{sub && <span className="sub block">{sub}</span>}</span></summary>
      {open && children}
    </details>
  );
}
