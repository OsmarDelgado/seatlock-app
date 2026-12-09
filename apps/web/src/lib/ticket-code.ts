const TICKET_CODE_LENGTH = 16;
const GROUP_SIZE = 4;

/** Display only: `9A4F7B2C8E1D4K9M` reads as `9A4F-7B2C-8E1D-4K9M`. Copying and lookups use the raw code. */
export function formatTicketCode(code: string): string {
    if (code.length !== TICKET_CODE_LENGTH) {
        return code;
    }
    const groups: string[] = [];
    for (let start = 0; start < code.length; start += GROUP_SIZE) {
        groups.push(code.slice(start, start + GROUP_SIZE));
    }
    return groups.join('-');
}
