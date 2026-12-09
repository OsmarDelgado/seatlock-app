import { useState } from 'react';

type CopyState = 'idle' | 'copied' | 'unavailable';

const HINTS: Record<CopyState, string> = {
    idle: '',
    copied: 'Folio copied.',
    unavailable: 'Could not copy automatically. Select the folio and copy it.',
};

export function CopyFolioButton({ folio }: { folio: string }) {
    const [state, setState] = useState<CopyState>('idle');

    const copy = async () => {
        const clipboard: Clipboard | undefined = navigator.clipboard;
        if (clipboard === undefined) {
            setState('unavailable');
            return;
        }
        try {
            await clipboard.writeText(folio);
            setState('copied');
        } catch {
            setState('unavailable');
        }
    };

    return (
        <>
            <button
                type="button"
                className="button button--secondary button--small"
                onClick={() => {
                    void copy();
                }}
            >
                Copy folio
            </button>
            <span className="muted copy-hint" role="status">
                {HINTS[state]}
            </span>
        </>
    );
}
