import { describeError } from '../lib/error-messages';

interface ErrorNoticeProps {
    error: unknown;
    /** Shown as a button when the failure is worth retrying. */
    onRetry?: () => void;
}

export function ErrorNotice({ error, onRetry }: ErrorNoticeProps) {
    const { message, retryable } = describeError(error);
    return (
        <div className="notice notice--error" role="alert">
            <p>{message}</p>
            {onRetry !== undefined && retryable && (
                <button type="button" className="button button--secondary" onClick={onRetry}>
                    Try again
                </button>
            )}
        </div>
    );
}
