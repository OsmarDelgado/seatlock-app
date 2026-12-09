import { useEffect, useRef } from 'react';

interface PageHeadingProps {
    children: string;
}

/** The page's h1. It takes focus when the page appears so keyboard and screen-reader users land on it. */
export function PageHeading({ children }: PageHeadingProps) {
    const heading = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        document.title = `${children} · Seatlock`;
        heading.current?.focus();
    }, [children]);

    return (
        <h1 ref={heading} tabIndex={-1} className="page-heading">
            {children}
        </h1>
    );
}
