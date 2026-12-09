import { Injectable, type PipeTransform } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { IDEMPOTENCY_KEY_HEADER } from './purchases.constants.js';

/** Validates the `Idempotency-Key` header: required (400 IDEMPOTENCY_KEY_REQUIRED) and a UUID (400 VALIDATION_ERROR). */
@Injectable()
export class IdempotencyKeyPipe implements PipeTransform<string | string[] | undefined, string> {
    transform(value: string | string[] | undefined): string {
        if (value === undefined || value === '') {
            throw new DomainError(
                ErrorCode.IdempotencyKeyRequired,
                `The ${IDEMPOTENCY_KEY_HEADER} header is required.`,
            );
        }
        if (typeof value !== 'string' || !isUUID(value)) {
            throw new DomainError(ErrorCode.ValidationError, `The ${IDEMPOTENCY_KEY_HEADER} header must be a UUID.`, {
                errors: [{ field: IDEMPOTENCY_KEY_HEADER, messages: ['must be a UUID'] }],
            });
        }
        return value;
    }
}
