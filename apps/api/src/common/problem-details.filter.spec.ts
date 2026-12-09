import { BadRequestException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { QueryFailedError } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { DatabaseConstraint, PostgresErrorCode } from './database-constraints.js';
import { DomainError, ErrorCode } from './domain-error.js';
import { resolveProblem } from './problem-details.filter.js';

function queryFailed(code: string, constraint?: string): QueryFailedError {
    const driverError = Object.assign(new Error('violates something with secret value'), { code, constraint });
    return new QueryFailedError('UPDATE ticket_tiers SET secret = $1', ['secret'], driverError);
}

describe('resolveProblem', () => {
    it('uses the status, message and extensions of a DomainError', () => {
        const problem = resolveProblem(new DomainError(ErrorCode.TripNotFound, 'The trip does not exist.', { a: 1 }));

        expect(problem).toEqual({
            status: 404,
            code: 'TRIP_NOT_FOUND',
            detail: 'The trip does not exist.',
            extensions: { a: 1 },
        });
    });

    it('exposes the headers of a DomainError only when it has some', () => {
        const withHeaders = resolveProblem(
            new DomainError(ErrorCode.IdempotencyKeyInUse, 'In use.', {}, { 'Retry-After': '1' }),
        );

        expect(withHeaders.headers).toEqual({ 'Retry-After': '1' });
        expect(resolveProblem(new DomainError(ErrorCode.TripNotFound, 'x'))).not.toHaveProperty('headers');
    });

    it('maps a capacity CHECK violation to 409 INSUFFICIENT_CAPACITY', () => {
        const problem = resolveProblem(
            queryFailed(PostgresErrorCode.CheckViolation, DatabaseConstraint.TicketTiersCapacity),
        );

        expect(problem).toMatchObject({ status: 409, code: 'INSUFFICIENT_CAPACITY' });
    });

    it('maps any other CHECK violation to a generic 500', () => {
        const problem = resolveProblem(queryFailed(PostgresErrorCode.CheckViolation, 'ticket_tiers_counts_check'));

        expect(problem).toEqual({ status: 500, code: 'INTERNAL_ERROR', extensions: {} });
    });

    it('maps a unique violation to 409 CONFLICT without leaking the constraint or values', () => {
        const problem = resolveProblem(
            queryFailed(PostgresErrorCode.UniqueViolation, DatabaseConstraint.PurchasesFolio),
        );

        expect(problem).toEqual({ status: 409, code: 'CONFLICT', extensions: {} });
    });

    it('maps any other database error to a generic 500', () => {
        expect(resolveProblem(queryFailed('42P01'))).toEqual({ status: 500, code: 'INTERNAL_ERROR', extensions: {} });
    });

    it('maps an unknown error to a generic 500 without detail', () => {
        expect(resolveProblem(new Error('secret internals'))).toEqual({
            status: 500,
            code: 'INTERNAL_ERROR',
            extensions: {},
        });
        expect(resolveProblem('not even an error')).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    });

    it('maps framework HTTP exceptions by status', () => {
        expect(resolveProblem(new NotFoundException('Cannot GET /api/nope'))).toEqual({
            status: 404,
            code: 'NOT_FOUND',
            extensions: {},
        });
        expect(resolveProblem(new BadRequestException('Unexpected token'))).toMatchObject({
            status: 400,
            code: 'VALIDATION_ERROR',
        });
        expect(resolveProblem(new HttpException('too large', HttpStatus.PAYLOAD_TOO_LARGE))).toMatchObject({
            status: 413,
            code: 'PAYLOAD_TOO_LARGE',
        });
        expect(resolveProblem(new ThrottlerException())).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    });

    it('keeps the status of any other 4xx HTTP exception as REQUEST_REJECTED', () => {
        expect(resolveProblem(new HttpException('nope', HttpStatus.METHOD_NOT_ALLOWED))).toEqual({
            status: 405,
            code: 'REQUEST_REJECTED',
            extensions: {},
        });
    });

    it('hides a 5xx HTTP exception behind INTERNAL_ERROR', () => {
        expect(resolveProblem(new HttpException('boom', HttpStatus.BAD_GATEWAY))).toEqual({
            status: 500,
            code: 'INTERNAL_ERROR',
            extensions: {},
        });
    });
});
