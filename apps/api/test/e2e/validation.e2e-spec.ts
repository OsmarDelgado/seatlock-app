import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Type } from 'class-transformer';
import { IsInt, IsString, MaxLength, Min } from 'class-validator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers/create-test-app.js';

class EchoDto {
    @IsString()
    @MaxLength(20)
    name!: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    quantity!: number;
}

@Controller('test-echo')
class EchoController {
    @Post()
    @HttpCode(200)
    echo(@Body() body: EchoDto): EchoDto {
        return body;
    }
}

describe('global ValidationPipe', () => {
    let app: NestNodeApplication;

    beforeAll(async () => {
        app = await createTestApp([EchoController]);
    });

    afterAll(async () => {
        await app.close();
    });

    it('accepts a valid body and applies explicit conversions', async () => {
        const response = await request(app.getHttpServer()).post('/api/test-echo').send({ name: 'Ana', quantity: '2' });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ name: 'Ana', quantity: 2 });
    });

    it('rejects properties that are not declared in the DTO', async () => {
        const response = await request(app.getHttpServer())
            .post('/api/test-echo')
            .send({ name: 'Ana', quantity: 1, priceCents: 0 });

        expect(response.status).toBe(400);
    });

    it('rejects a body that breaks a constraint', async () => {
        const response = await request(app.getHttpServer()).post('/api/test-echo').send({ name: 'Ana', quantity: 0 });

        expect(response.status).toBe(400);
    });
});
