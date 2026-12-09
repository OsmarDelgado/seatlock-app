interface QuantityStepperProps {
    label: string;
    value: number;
    max: number;
    disabled?: boolean;
    onChange: (value: number) => void;
}

export function QuantityStepper({ label, value, max, disabled = false, onChange }: QuantityStepperProps) {
    return (
        <div className="stepper" role="group" aria-label={`Tickets: ${label}`}>
            <button
                type="button"
                className="button button--secondary stepper__button"
                aria-label={`Remove one ${label} ticket`}
                disabled={disabled || value <= 0}
                onClick={() => {
                    onChange(value - 1);
                }}
            >
                −
            </button>
            <output className="stepper__value" aria-live="polite">
                {value}
            </output>
            <button
                type="button"
                className="button button--secondary stepper__button"
                aria-label={`Add one ${label} ticket`}
                disabled={disabled || value >= max}
                onClick={() => {
                    onChange(value + 1);
                }}
            >
                +
            </button>
        </div>
    );
}
