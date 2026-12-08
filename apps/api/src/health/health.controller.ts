import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { type HealthStatus, HealthService } from './health.service.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
    constructor(private readonly healthService: HealthService) {}

    @Get()
    @ApiOkResponse({ description: 'The API and its database are up.' })
    @ApiServiceUnavailableResponse({ description: 'The database does not answer.' })
    async check(): Promise<HealthStatus> {
        const health = await this.healthService.check();
        if (health.db === 'down') {
            throw new DomainError(ErrorCode.ServiceUnavailable, 'The database does not answer.', { db: health.db });
        }
        return health;
    }
}
