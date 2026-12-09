import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { IdempotencyKeyPipe } from './idempotency-key.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from './purchases.constants.js';

const pipe = new IdempotencyKeyPipe();

/** The validated `Idempotency-Key` header, typed with node:http only (Nest's `@Headers` cannot take a pipe here). */
export const IdempotencyKey = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<IncomingMessage>();
    return pipe.transform(request.headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()]);
});
