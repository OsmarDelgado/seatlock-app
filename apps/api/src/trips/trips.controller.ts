import { Controller, Get, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SearchTripsQuery } from './dto/search-trips.query.js';
import { type TripSearchPage, TripsService } from './trips.service.js';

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
}
