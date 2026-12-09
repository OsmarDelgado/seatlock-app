interface LoadingNoticeProps {
    children: string;
}

export function LoadingNotice({ children }: LoadingNoticeProps) {
    return (
        <p className="notice notice--loading" role="status">
            {children}
        </p>
    );
}
