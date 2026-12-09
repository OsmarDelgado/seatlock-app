import { Body, Controller, Get, Logger, Post } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Type } from 'class-transformer';
import { IsInt, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DomainError, ErrorCode } from '../../src/common/domain-error.js';
import { LogEvent } from '../../src/common/log-events.js';
import { createTestApp } from '../helpers/create-test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;
const SECRET = 'secret-internal-detail';

class NestedDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    quantity!: number;
}

class ProbeDto {
    @IsString()
    @MaxLength(5)
    name!: string;

    @ValidateNested()
    @Type(() => NestedDto)
    nested!: NestedDto;
}

@Controller('test-errors')
class ErrorProbeController {
    constructor(private readonly dataSource: DataSource) {}

    @Get('domain')
    domain(): never {
        throw new DomainError(ErrorCode.PaymentDeclined, 'The payment was declined.', {
            folio: 'SLK-AAAA-BBBB-CCCC',
            code: 'HIJACKED',
        });
    }

    @Get('domain-headers')
    domainHeaders(): never {
        throw new DomainError(ErrorCode.IdempotencyKeyInUse, 'In use.', {}, { 'Retry-After': '1' });
    }

    @Get('crash')
    crash(): never {
        throw new Error(SECRET);
    }

    @Get('sql')
    async sql(): Promise<unknown> {
        return this.dataSource.query(`SELECT * FROM ${SECRET.replaceAll('-', '_')}`);
    }

    @Post('validate')
    validate(@Body() body: ProbeDto): ProbeDto {
        return body;
    }
}

describe('problem+json error contract', () => {
    let app: NestNodeApplication;

    beforeAll(async () => {
        app = await createTestApp([ErrorProbeController]);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        await app.close();
    });

    it('answers an unknown route with a 404 problem', async () => {
        const response = await request(app.getHttpServer()).get('/api/does-not-exist');

        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(response.body).toEqual({
            type: 'about:blank',
            title: 'Not Found',
            status: 404,
            code: 'NOT_FOUND',
            requestId: response.headers['x-request-id'],
        });
    });

    it('translates a DomainError with its extensions, never letting them override reserved members', async () => {
        const response = await request(app.getHttpServer()).get('/api/test-errors/domain');

        expect(response.status).toBe(402);
        expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(response.body).toEqual({
            type: 'about:blank',
            title: 'Payment Required',
            status: 402,
            code: 'PAYMENT_DECLINED',
            detail: 'The payment was declined.',
            requestId: response.headers['x-request-id'],
            folio: 'SLK-AAAA-BBBB-CCCC',
        });
    });

    it('sends the headers a DomainError carries', async () => {
        const response = await request(app.getHttpServer()).get('/api/test-errors/domain-headers');

        expect(response.status).toBe(409);
        expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(response.headers['retry-after']).toBe('1');
    });

    describe('X-Request-Id', () => {
        it('echoes a safe incoming id in the header and the problem', async () => {
            const response = await request(app.getHttpServer())
                .get('/api/does-not-exist')
                .set('X-Request-Id', 'client-id_1.2');

            expect(response.headers['x-request-id']).toBe('client-id_1.2');
            expect(response.body).toMatchObject({ requestId: 'client-id_1.2' });
        });

        it('replaces an unsafe incoming id with a generated UUID', async () => {
            const response = await request(app.getHttpServer())
                .get('/api/does-not-exist')
                .set('X-Request-Id', 'x'.repeat(65));

            expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
            expect(response.body).toMatchObject({ requestId: response.headers['x-request-id'] });
        });

        it('is generated for successful responses too', async () => {
            const response = await request(app.getHttpServer()).get('/api/health');

            expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
        });
    });

    it('answers validation failures with 400 VALIDATION_ERROR listing fields without echoing values', async () => {
        const response = await request(app.getHttpServer())
            .post('/api/test-errors/validate')
            .send({ name: 'too-long-value', nested: { quantity: 0 }, extra: 'secret-extra-value' });

        expect(response.status).toBe(400);
        expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(response.body).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', title: 'Bad Request' });
        const errors = (response.body as { errors: { field: string; messages: string[] }[] }).errors;
        expect(errors.map((error) => error.field).sort()).toEqual(['extra', 'name', 'nested.quantity']);
        for (const error of errors) {
            expect(error.messages.length).toBeGreaterThan(0);
        }
        expect(JSON.stringify(response.body)).not.toContain('too-long-value');
        expect(JSON.stringify(response.body)).not.toContain('secret-extra-value');
    });

    it('answers malformed JSON with 400 VALIDATION_ERROR', async () => {
        const response = await request(app.getHttpServer())
            .post('/api/test-errors/validate')
            .set('Content-Type', 'application/json')
            .send('{"name":');

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('answers bodies over 16 kb with 413 PAYLOAD_TOO_LARGE', async () => {
        const response = await request(app.getHttpServer())
            .post('/api/test-errors/validate')
            .set('Content-Type', 'application/json')
            .send(JSON.stringify({ name: 'x'.repeat(17 * 1024) }));

        expect(response.status).toBe(413);
        expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(response.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', requestId: expect.any(String) as string });
    });

    it.each([['/api/test-errors/crash'], ['/api/test-errors/sql']])(
        'hides internals of %s behind a 500 INTERNAL_ERROR and logs it with its request id',
        async (path) => {
            const logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

            const response = await request(app.getHttpServer()).get(path).set('X-Request-Id', 'req-500');

            expect(response.status).toBe(500);
            expect(response.headers['content-type']).toMatch(PROBLEM_JSON);
            expect(response.body).toEqual({
                type: 'about:blank',
                title: 'Internal Server Error',
                status: 500,
                code: 'INTERNAL_ERROR',
                requestId: 'req-500',
            });
            expect(JSON.stringify(response.body)).not.toMatch(/secret|SELECT/i);
            expect(logError).toHaveBeenCalledWith(
                expect.objectContaining({ event: LogEvent.HttpInternalError, requestId: 'req-500' }),
            );
            expect(JSON.stringify(logError.mock.calls)).not.toMatch(/secret/i);
        },
    );
});
