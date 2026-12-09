import type { Ref } from 'react';
import { describeError } from '../lib/error-messages';

interface ErrorNoticeProps {
    error: unknown;
    /** Shown as a button when the failure is worth retrying. */
    onRetry?: () => void;
    /** Lets a page move focus to the notice when it appears. */
    ref?: Ref<HTMLDivElement>;
}

export function ErrorNotice({ error, onRetry, ref }: ErrorNoticeProps) {
    const { message, retryable } = describeError(error);
    return (
        <div className="notice notice--error" role="alert" tabIndex={-1} ref={ref}>
            <p>{message}</p>
            {onRetry !== undefined && retryable && (
                <button type="button" className="button button--secondary" onClick={onRetry}>
                    Try again
                </button>
            )}
        </div>
    );
}
