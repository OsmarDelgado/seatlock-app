import { PAYMENT_OPTIONS } from './payment-options';

interface PaymentFieldsetProps {
    token: string;
    disabled: boolean;
    onChange: (token: string) => void;
}

/** The "Test payment (sandbox)" card: which answer the simulated payment provider gives. */
export function PaymentFieldset({ token, disabled, onChange }: PaymentFieldsetProps) {
    return (
        <fieldset className="card" disabled={disabled}>
            <legend>Test payment (sandbox)</legend>
            <p className="muted checkout__note">
                Sandbox mode: no real charge is made. Choose how the payment provider should respond.
            </p>
            <div className="option-list">
                {PAYMENT_OPTIONS.map((option) => (
                    <label key={option.token} className="option">
                        <input
                            type="radio"
                            name="payment"
                            value={option.token}
                            checked={token === option.token}
                            onChange={() => {
                                onChange(option.token);
                            }}
                        />
                        <span>
                            <span className="option__label">{option.label}</span>
                            <span className="option__description muted">{option.description}</span>
                        </span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
}
