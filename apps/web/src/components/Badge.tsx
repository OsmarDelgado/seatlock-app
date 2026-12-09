import type { ReactNode } from 'react';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** A small status label. It always carries text: colour alone never states the status. */
export function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
    return <span className={`badge badge--${tone}`}>{children}</span>;
}
