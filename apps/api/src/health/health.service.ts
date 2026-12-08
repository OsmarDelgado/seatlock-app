import { Injectable, Logger } from '@nestjs/common';
import { LogEvent } from '../common/log-events.js';
import { HealthRepository } from './health.repository.js';

export interface HealthStatus {
    status: 'ok' | 'error';
    db: 'up' | 'down';
}

@Injectable()
export class HealthService {
    private readonly logger = new Logger(HealthService.name);

    constructor(private readonly healthRepository: HealthRepository) {}

    async check(): Promise<HealthStatus> {
        try {
            await this.healthRepository.ping();
            return { status: 'ok', db: 'up' };
        } catch (error) {
            this.logger.warn({
                event: LogEvent.HealthDbDown,
                reason: error instanceof Error ? error.message : 'unknown',
            });
            return { status: 'error', db: 'down' };
        }
    }
}
