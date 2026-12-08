import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SearchTripsQuery } from './dto/search-trips.query.js';
import { TripIdParams } from './dto/trip-id.params.js';
import { type TripAvailability, type TripDetail, type TripSearchPage, TripsService } from './trips.service.js';

@ApiTags('trips')
@Controller('trips')
export class TripsController {
    constructor(private readonly tripsService: TripsService) {}

    @Get()
    @ApiOkResponse({ description: 'One page of trips, soonest departure first.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
    search(@Query() query: SearchTripsQuery): Promise<TripSearchPage> {
        return this.tripsService.search(query);
    }

    @Get(':id')
    @ApiOkResponse({ description: 'The trip, whether it is on sale, and its tiers (cheapest first).' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
    @ApiNotFoundResponse({ description: 'TRIP_NOT_FOUND' })
    getTrip(@Param() params: TripIdParams): Promise<TripDetail> {
        return this.tripsService.getTrip(params.id);
    }

    @Get(':id/availability')
    @ApiOkResponse({ description: 'Seats still available per tier.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
    @ApiNotFoundResponse({ description: 'TRIP_NOT_FOUND' })
    getAvailability(@Param() params: TripIdParams): Promise<TripAvailability> {
        return this.tripsService.getAvailability(params.id);
    }
}
