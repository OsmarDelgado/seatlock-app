import type { ReactNode } from 'react';
import { Notice } from './Notice';

interface EmptyNoticeProps {
    children: ReactNode;
}

export function EmptyNotice({ children }: EmptyNoticeProps) {
    return <Notice>{children}</Notice>;
}
