import { useId, type ReactNode } from 'react';

interface ControlProps {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': true | undefined;
}

interface FieldProps {
    label: string;
    hint?: string;
    error?: string;
    /** Receives the attributes that tie the control to its label, hint and error. */
    children: (control: ControlProps) => ReactNode;
}

/** A visible label, an optional hint and an error message wired to one form control. */
export function Field({ label, hint, error, children }: FieldProps) {
    const id = useId();
    const hintId = `${id}-hint`;
    const errorId = `${id}-error`;
    const describedBy =
        [hint === undefined ? undefined : hintId, error === undefined ? undefined : errorId]
            .filter(Boolean)
            .join(' ') || undefined;

    return (
        <div className="field">
            <label htmlFor={id}>{label}</label>
            {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error === undefined ? undefined : true })}
            {hint !== undefined && (
                <p id={hintId} className="field__hint">
                    {hint}
                </p>
            )}
            {error !== undefined && (
                <p id={errorId} className="field__error">
                    {error}
                </p>
            )}
        </div>
    );
}
