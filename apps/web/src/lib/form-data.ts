/** A text field of a submitted form, trimmed; empty when it is missing or is a file. */
export function readText(data: FormData, name: string): string {
    const value = data.get(name);
    return typeof value === 'string' ? value.trim() : '';
}
