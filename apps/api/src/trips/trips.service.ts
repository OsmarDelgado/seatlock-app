import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { SearchTripsQuery } from './dto/search-trips.query.js';
import { DEFAULT_TRIP_SEARCH_ORDER } from './trips.constants.js';
import { type TripSummary, TripsRepository } from './trips.repository.js';

export interface TripSearchPage {
    items: TripSummary[];
    page: number;
    limit: number;
    total: number;
}

@Injectable()
export class TripsService {
    constructor(
        private readonly tripsRepository: TripsRepository,
        private readonly config: ConfigService<EnvironmentVariables, true>,
    ) {}

    async search(query: SearchTripsQuery): Promise<TripSearchPage> {
        const { items, total } = await this.tripsRepository.search({
            origin: query.origin,
            destination: query.destination,
            date: query.date,
            timeZone: this.config.get('BUSINESS_TIMEZONE', { infer: true }),
            limit: query.limit,
            offset: (query.page - 1) * query.limit,
            order: DEFAULT_TRIP_SEARCH_ORDER,
        });
        return { items, page: query.page, limit: query.limit, total };
    }
}
