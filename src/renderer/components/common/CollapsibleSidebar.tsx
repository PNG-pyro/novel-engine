import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';

type Props = {
  id: string;
  label: string;
  storageKey: string;
  children: ReactNode;
};

/** Keep the sidebar mounted so its scroll position and local state survive hiding. */
export function CollapsibleSidebar({ id, label, storageKey, children }: Props) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === 'true';
    } catch {
      return false;
    }
  });

  function toggle() {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(storageKey, String(!collapsed));
    } catch {
      // The toggle still works when storage is unavailable.
    }
  }

  const action = (collapsed ? 'Show ' : 'Hide ') + label;
  return (
    <div className="relative shrink-0">
      <div id={id} hidden={collapsed} className="h-full">
        <div className="flex h-full">{children}</div>
      </div>
      <button
        type="button"
        aria-controls={id}
        aria-expanded={!collapsed}
        aria-label={action}
        title={action}
        onClick={toggle}
        className={`absolute top-1/2 z-20 flex h-9 w-4 -translate-y-1/2 items-center justify-center rounded border border-ne-line bg-ne-bg1 text-ne-ink-faint transition-colors hover:text-ne-brass-hi ${
          collapsed ? 'left-0' : '-right-2'
        }`}
      >
        <Icon name="chevronRight" size={11} strokeWidth={2} className={collapsed ? '' : 'rotate-180'} />
      </button>
    </div>
  );
}
