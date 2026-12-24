// Tabs of a screen. The arrow keys go from one to the next, Tab goes on into what the tab shows.
import type { ReactNode } from 'react';

export function Tabs<T extends string>({ label, tabs, on, onChange, panel }: { label: string; tabs: { id: T; text: ReactNode }[]; on: T; onChange: (id: T) => void; panel?: string }) {
  const go = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const n = (tabs.findIndex((x) => x.id === on) + by + tabs.length) % tabs.length;
    onChange(tabs[n]!.id);
    (e.currentTarget.children[n] as HTMLElement).focus();
  };
  return <div className="tabs" role="tablist" aria-label={label} onKeyDown={go}>{tabs.map((x) => <button key={x.id} type="button" role="tab" id={panel && `${panel}-${x.id}`} aria-selected={x.id === on} aria-controls={panel} tabIndex={x.id === on ? 0 : -1} className={x.id === on ? 'on' : ''} onClick={() => onChange(x.id)}>{x.text}</button>)}</div>;
}
