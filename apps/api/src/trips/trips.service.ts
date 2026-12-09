import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import type { SearchTripsQuery } from './dto/search-trips.query.js';
import { isSalesOpen } from './sales-window.js';
import { DEFAULT_TRIP_SEARCH_ORDER } from './trips.constants.js';
import { type TierDetail, type TripSummary, type TripWithTiers, TripsRepository } from './trips.repository.js';

export interface TripSearchPage {
    items: TripSummary[];
    page: number;
    limit: number;
    total: number;
}

export interface TripDetail extends TripWithTiers {
    salesOpen: boolean;
}

export interface TripAvailability {
    tripId: string;
    salesOpen: boolean;
    tiers: Pick<TierDetail, 'code' | 'available'>[];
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

    async getTrip(tripId: string): Promise<TripDetail> {
        const trip = await this.findTripOrFail(tripId);
        return {
            id: trip.id,
            origin: trip.origin,
            destination: trip.destination,
            departureAt: trip.departureAt,
            status: trip.status,
            salesOpen: this.salesOpen(trip, new Date()),
            tiers: trip.tiers,
        };
    }

    async getAvailability(tripId: string): Promise<TripAvailability> {
        const trip = await this.findTripOrFail(tripId);
        return {
            tripId: trip.id,
            salesOpen: this.salesOpen(trip, new Date()),
            tiers: trip.tiers.map(({ code, available }) => ({ code, available })),
        };
    }

    private async findTripOrFail(tripId: string): Promise<TripWithTiers> {
        const trip = await this.tripsRepository.findWithTiers(tripId);
        if (trip === null) {
            throw new DomainError(ErrorCode.TripNotFound, 'The trip does not exist.');
        }
        return trip;
    }

    private salesOpen(trip: TripWithTiers, now: Date): boolean {
        return isSalesOpen({
            departureAt: trip.departureAt,
            status: trip.status,
            now,
            cutoffMinutes: this.config.get('SALES_CUTOFF_MINUTES', { infer: true }),
        });
    }
}
