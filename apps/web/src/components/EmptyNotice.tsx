import type { ReactNode } from 'react';

interface EmptyNoticeProps {
    children: ReactNode;
}

export function EmptyNotice({ children }: EmptyNoticeProps) {
    return <div className="notice">{children}</div>;
}
