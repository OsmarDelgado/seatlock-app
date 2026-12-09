import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ensureRequestId } from './request-id.middleware.js';

/** Injects the id of the current request (the one echoed in `X-Request-Id`), typed with node:http only. */
export const RequestId = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
    const http = context.switchToHttp();
    return ensureRequestId(http.getRequest<IncomingMessage>(), http.getResponse<ServerResponse>());
});
