import type { ReactNode } from 'react';

/** Decorative inline icons: sized by CSS, coloured by `currentColor`, hidden from assistive technology. */
function Icon({ children }: { children: ReactNode }) {
    return (
        <svg
            className="icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            {children}
        </svg>
    );
}

export function TicketIcon() {
    return (
        <Icon>
            <path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4Z" />
            <path d="M10 9v.01M10 12v.01M10 15v.01" />
        </Icon>
    );
}

export function BusIcon() {
    return (
        <Icon>
            <rect x="5" y="3" width="14" height="15" rx="3" />
            <path d="M5 11h14M9 21v-3M15 21v-3M9 15h.01M15 15h.01" />
        </Icon>
    );
}

export function ArrowLeftIcon() {
    return (
        <Icon>
            <path d="M19 12H5M11 6l-6 6 6 6" />
        </Icon>
    );
}

export function ChevronLeftIcon() {
    return (
        <Icon>
            <path d="m15 6-6 6 6 6" />
        </Icon>
    );
}

export function ChevronRightIcon() {
    return (
        <Icon>
            <path d="m9 6 6 6-6 6" />
        </Icon>
    );
}

export function InfoIcon() {
    return (
        <Icon>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8v.01" />
        </Icon>
    );
}

export function CheckCircleIcon() {
    return (
        <Icon>
            <circle cx="12" cy="12" r="9" />
            <path d="m8 12.5 2.5 2.5L16 9.5" />
        </Icon>
    );
}

export function AlertTriangleIcon() {
    return (
        <Icon>
            <path d="M10.3 4.3 2.7 18a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" />
            <path d="M12 10v4M12 17.5v.01" />
        </Icon>
    );
}

export function AlertCircleIcon() {
    return (
        <Icon>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5M12 16v.01" />
        </Icon>
    );
}

export function CopyIcon() {
    return (
        <Icon>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
        </Icon>
    );
}
