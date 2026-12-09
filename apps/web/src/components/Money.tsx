import { formatMoney } from '../lib/format';

interface MoneyProps {
    cents: number;
    currency: string;
}

export function Money({ cents, currency }: MoneyProps) {
    return <span className="money">{formatMoney(cents, currency)}</span>;
}
