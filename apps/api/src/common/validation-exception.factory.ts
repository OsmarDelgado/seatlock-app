import type { ValidationError } from 'class-validator';
import { DomainError, ErrorCode } from './domain-error.js';

export interface FieldError {
    /** Dotted path of the property, e.g. `items.0.quantity`. */
    field: string;
    messages: string[];
}

function collectFieldErrors(errors: ValidationError[], parentPath: string, into: FieldError[]): void {
    for (const error of errors) {
        const field = parentPath === '' ? error.property : `${parentPath}.${error.property}`;
        const messages = Object.values(error.constraints ?? {});
        if (messages.length > 0) {
            into.push({ field, messages });
        }
        collectFieldErrors(error.children ?? [], field, into);
    }
}

/**
 * Builds the 400 VALIDATION_ERROR thrown by the global ValidationPipe. Only property paths and the
 * constraint messages travel (class-validator's default messages never include the rejected value).
 */
export function validationExceptionFactory(errors: ValidationError[]): DomainError {
    const fieldErrors: FieldError[] = [];
    collectFieldErrors(errors, '', fieldErrors);
    return new DomainError(ErrorCode.ValidationError, 'The request is not valid.', { errors: fieldErrors });
}
