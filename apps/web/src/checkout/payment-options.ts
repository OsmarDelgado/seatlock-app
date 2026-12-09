export interface PaymentOption {
    token: string;
    label: string;
    description: string;
}

/** The payment provider is simulated: each choice is a token it answers to deterministically. */
export const PAYMENT_OPTIONS: PaymentOption[] = [
    { token: 'tok_success', label: 'Approve payment', description: 'The payment goes through.' },
    { token: 'tok_declined', label: 'Decline payment', description: 'The provider refuses the payment.' },
    {
        token: 'tok_timeout',
        label: 'No response from the provider',
        description: 'The provider does not answer, so the outcome stays unknown for a while.',
    },
];

export const DEFAULT_PAYMENT_TOKEN = PAYMENT_OPTIONS[0].token;
