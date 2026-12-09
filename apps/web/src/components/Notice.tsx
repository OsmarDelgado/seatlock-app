import type { ReactNode, Ref } from 'react';
import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon, InfoIcon } from './icons';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

interface NoticeProps {
    tone?: NoticeTone;
    /** A short bold line above the message. */
    title?: string;
    /** The larger card-like variant used for the outcome of a purchase. */
    banner?: boolean;
    role?: 'alert' | 'status';
    /** Makes the notice focusable by script, so a page can move focus to it when it appears. */
    focusable?: boolean;
    ref?: Ref<HTMLDivElement>;
    children: ReactNode;
}

const ICONS: Record<NoticeTone, ReactNode> = {
    info: <InfoIcon />,
    success: <CheckCircleIcon />,
    warning: <AlertTriangleIcon />,
    error: <AlertCircleIcon />,
};

/** An inline alert: tinted container, an icon and text, so the tone never relies on colour alone. */
export function Notice({ tone = 'info', title, banner = false, role, focusable = false, ref, children }: NoticeProps) {
    const className = ['notice', `notice--${tone}`, banner ? 'notice--banner' : undefined].filter(Boolean).join(' ');
    return (
        <div className={className} role={role} tabIndex={focusable ? -1 : undefined} ref={ref}>
            {ICONS[tone]}
            <div className="notice__body">
                {title !== undefined && <p className="notice__title">{title}</p>}
                {children}
            </div>
        </div>
    );
}
