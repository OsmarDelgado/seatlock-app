interface LoadingNoticeProps {
    children: string;
}

export function LoadingNotice({ children }: LoadingNoticeProps) {
    return (
        <p className="loading-note" role="status">
            {children}
        </p>
    );
}
