import { plainToInstance, Transform, Type } from 'class-transformer';
import {
    IsBoolean,
    IsEnum,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Length,
    Max,
    Min,
    MinLength,
    registerDecorator,
    validateSync,
} from 'class-validator';

export enum NodeEnvironment {
    Development = 'development',
    Production = 'production',
    Test = 'test',
}

function toBoolean({ value }: { value: unknown }): unknown {
    if (value === 'true') {
        return true;
    }
    if (value === 'false') {
        return false;
    }
    return value;
}

/**
 * `Intl.DateTimeFormat` accepts UTC offsets such as `+05:00`, but PostgreSQL reads an offset with POSIX sign
 * semantics (reversed), so the date filter would silently shift. Only names are safe, and no IANA name starts
 * with a sign or a digit.
 */
const UTC_OFFSET_PREFIX = /^[+\-\d]/;

function isKnownTimeZone(value: unknown): boolean {
    if (typeof value !== 'string' || value.trim() === '' || UTC_OFFSET_PREFIX.test(value.trim())) {
        return false;
    }
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

/** Fails startup on a time zone the runtime cannot resolve or that is a UTC offset, instead of on the first search. */
function IsTimeZone() {
    return (target: object, propertyName: string): void => {
        registerDecorator({
            name: 'isTimeZone',
            target: target.constructor,
            propertyName,
            validator: {
                validate: isKnownTimeZone,
                defaultMessage: () =>
                    `${propertyName} must be an IANA time zone name such as America/Mexico_City, not a UTC offset`,
            },
        });
    };
}

/**
 * Every environment variable the API reads. Values are validated once at startup;
 * an invalid or missing required value stops the process (fail fast).
 */
export class EnvironmentVariables {
    @IsEnum(NodeEnvironment)
    NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(65535)
    PORT = 3001;

    @IsString()
    @IsNotEmpty()
    DB_HOST!: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(65535)
    DB_PORT = 5432;

    @IsString()
    @IsNotEmpty()
    DB_USER!: string;

    @IsString()
    @IsNotEmpty()
    DB_PASSWORD!: string;

    @IsString()
    @IsNotEmpty()
    DB_NAME!: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    DB_POOL_MAX = 20;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    RESERVATION_TTL_SECONDS = 600;

    @Type(() => Number)
    @IsInt()
    @Min(0)
    SALES_CUTOFF_MINUTES = 30;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    MAX_TICKETS_PER_PURCHASE = 10;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    MAX_ITEMS_PER_PURCHASE = 5;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    PAYMENT_TIMEOUT_MS = 5000;

    @IsString()
    @Length(3, 3)
    DEFAULT_CURRENCY = 'MXN';

    @Transform(toBoolean)
    @IsBoolean()
    JOBS_ENABLED = true;

    @Transform(toBoolean)
    @IsBoolean()
    THROTTLE_ENABLED = true;

    @IsString()
    @IsNotEmpty()
    @IsTimeZone()
    BUSINESS_TIMEZONE = 'America/Mexico_City';

    /**
     * The only payment gateway is the simulated one (ADR-013). In production the API refuses to start unless an
     * operator states this explicitly; outside production the mock is always allowed.
     */
    @Transform(toBoolean)
    @IsBoolean()
    ALLOW_MOCK_PAYMENTS = false;

    /** The seed script creates demo trips and a cashier with a known key, so it does nothing unless this is true. */
    @Transform(toBoolean)
    @IsBoolean()
    SEED_DEVELOPMENT_DATA = false;

    /** Plaintext POS key of the development cashier. Only the seed script needs it (and then requires it). */
    @IsOptional()
    @IsString()
    @MinLength(16)
    SEED_POS_API_KEY?: string;
}

/**
 * Validates a raw key/value map (from ConfigModule or the migrations CLI).
 * It never reads process.env itself.
 */
export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
    const env = plainToInstance(EnvironmentVariables, raw, {
        enableImplicitConversion: false,
    });
    const errors = validateSync(env, { skipMissingProperties: false });
    if (errors.length > 0) {
        const details = errors.map((error) => Object.values(error.constraints ?? {}).join(', ')).join('; ');
        throw new Error(`Invalid environment configuration: ${details}`);
    }
    return env;
}
