import { STATUS_CODES, type IncomingMessage, type ServerResponse } from 'node:http';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { DatabaseConstraint, PostgresErrorCode } from './database-constraints.js';
import {
    DomainError,
    ERROR_CODE_HTTP_STATUS,
    ErrorCode,
    type ProblemExtensions,
    type ProblemHeaders,
} from './domain-error.js';
import { LogEvent } from './log-events.js';
import { ensureRequestId } from './request-id.middleware.js';

const PROBLEM_CONTENT_TYPE = 'application/problem+json';
const PROBLEM_TYPE = 'about:blank';

export interface ResolvedProblem {
    status: number;
    code: ErrorCode;
    detail?: string;
    extensions: ProblemExtensions;
    /** Only present when a DomainError carries headers. */
    headers?: ProblemHeaders;
}

/** RFC 9457 body. With `type: about:blank` the title is the HTTP status phrase; `code` carries the meaning. */
interface ProblemBody {
    type: string;
    title: string;
    status: number;
    code: ErrorCode;
    detail?: string;
    requestId: string;
    [extension: string]: unknown;
}

interface PostgresErrorFields {
    code?: string;
    constraint?: string;
}

/** Framework (non-domain) HTTP errors the API answers with their own code. Other 4xx keep their status. */
const HTTP_STATUS_ERROR_CODE: Partial<Record<number, ErrorCode>> = {
    [HttpStatus.BAD_REQUEST]: ErrorCode.ValidationError,
    [HttpStatus.NOT_FOUND]: ErrorCode.NotFound,
    [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PayloadTooLarge,
    [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RateLimited,
};

const INTERNAL_ERROR: ResolvedProblem = {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    code: ErrorCode.InternalError,
    extensions: {},
};

function fromCode(code: ErrorCode): ResolvedProblem {
    return { status: ERROR_CODE_HTTP_STATUS[code], code, extensions: {} };
}

function fromHttpException(exception: HttpException): ResolvedProblem {
    const status = exception.getStatus();
    if (status >= Number(HttpStatus.INTERNAL_SERVER_ERROR)) {
        return INTERNAL_ERROR;
    }
    const code = HTTP_STATUS_ERROR_CODE[status];
    if (code !== undefined) {
        return fromCode(code);
    }
    return { status, code: ErrorCode.RequestRejected, extensions: {} };
}

/** CLAUDE.md section 5: 23505 → 409; 23514 on the capacity CHECK → 409 INSUFFICIENT_CAPACITY; anything else → 500. */
function fromPostgresError({ code, constraint }: PostgresErrorFields): ResolvedProblem {
    if (code === PostgresErrorCode.UniqueViolation) {
        return fromCode(ErrorCode.Conflict);
    }
    if (code === PostgresErrorCode.CheckViolation && constraint === DatabaseConstraint.TicketTiersCapacity) {
        return fromCode(ErrorCode.InsufficientCapacity);
    }
    return INTERNAL_ERROR;
}

/**
 * Pure translation of anything thrown into a problem. Only DomainError carries a `detail`:
 * framework, database and unknown errors never expose their message.
 */
export function resolveProblem(exception: unknown): ResolvedProblem {
    if (exception instanceof DomainError) {
        const problem: ResolvedProblem = {
            status: exception.status,
            code: exception.code,
            detail: exception.message,
            extensions: exception.extensions,
        };
        if (Object.keys(exception.headers).length > 0) {
            problem.headers = exception.headers;
        }
        return problem;
    }
    if (exception instanceof HttpException) {
        return fromHttpException(exception);
    }
    if (exception instanceof QueryFailedError) {
        return fromPostgresError(exception.driverError as PostgresErrorFields);
    }
    return INTERNAL_ERROR;
}

/** Fields safe to log for an unexpected error: its class and, for Postgres, the SQLSTATE and constraint. */
function describeInternalError(exception: unknown): Record<string, unknown> {
    if (exception instanceof QueryFailedError) {
        const { code, constraint } = exception.driverError as PostgresErrorFields;
        return { errorName: exception.name, pgCode: code, constraint };
    }
    if (exception instanceof Error) {
        return { errorName: exception.name };
    }
    return { errorName: typeof exception };
}

/** Global filter: every error leaves the API as application/problem+json (RFC 9457). */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
    private readonly logger = new Logger(ProblemDetailsFilter.name);

    constructor(private readonly adapterHost: HttpAdapterHost) {}

    catch(exception: unknown, host: ArgumentsHost): void {
        const http = host.switchToHttp();
        const request = http.getRequest<IncomingMessage>();
        const response = http.getResponse<ServerResponse>();
        const requestId = ensureRequestId(request, response);
        const problem = resolveProblem(exception);

        if (problem.code === ErrorCode.InternalError) {
            this.logger.error({ event: LogEvent.HttpInternalError, requestId, ...describeInternalError(exception) });
        }

        const body: ProblemBody = {
            ...problem.extensions,
            type: PROBLEM_TYPE,
            title: STATUS_CODES[problem.status] ?? 'Error',
            status: problem.status,
            code: problem.code,
            requestId,
        };
        if (problem.detail !== undefined) {
            body.detail = problem.detail;
        }

        const { httpAdapter } = this.adapterHost;
        if (httpAdapter.isHeadersSent(response)) {
            return;
        }
        for (const [name, value] of Object.entries(problem.headers ?? {})) {
            httpAdapter.setHeader(response, name, value);
        }
        httpAdapter.setHeader(response, 'Content-Type', PROBLEM_CONTENT_TYPE);
        httpAdapter.reply(response, body, problem.status);
    }
}
