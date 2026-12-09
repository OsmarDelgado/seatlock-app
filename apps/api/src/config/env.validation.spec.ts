import { describe, expect, it } from 'vitest';
import { NodeEnvironment, validateEnv } from './env.validation.js';

const requiredVars = {
    DB_HOST: 'localhost',
    DB_USER: 'seatlock',
    DB_PASSWORD: 'secret',
    DB_NAME: 'seatlock',
};

describe('validateEnv', () => {
    it('applies defaults and converts strings to typed values', () => {
        const env = validateEnv({ ...requiredVars, DB_PORT: '6543', THROTTLE_ENABLED: 'false' });

        expect(env.NODE_ENV).toBe(NodeEnvironment.Development);
        expect(env.PORT).toBe(3001);
        expect(env.DB_PORT).toBe(6543);
        expect(env.THROTTLE_ENABLED).toBe(false);
        expect(env.JOBS_ENABLED).toBe(true);
        expect(env.BUSINESS_TIMEZONE).toBe('America/Mexico_City');
    });

    it('rejects a missing required variable', () => {
        const withoutHost: Record<string, string> = { ...requiredVars };
        delete withoutHost.DB_HOST;

        expect(() => validateEnv(withoutHost)).toThrow(/DB_HOST/);
    });

    it('rejects a value with the wrong type', () => {
        expect(() => validateEnv({ ...requiredVars, DB_POOL_MAX: 'many' })).toThrow(/DB_POOL_MAX/);
    });

    it('rejects a boolean flag that is not true or false', () => {
        expect(() => validateEnv({ ...requiredVars, JOBS_ENABLED: 'yes' })).toThrow(/JOBS_ENABLED/);
    });

    it.each(['America/Mexico_City', 'UTC', 'america/mexico_city', 'Etc/GMT+5'])('accepts the time zone %s', (zone) => {
        expect(validateEnv({ ...requiredVars, BUSINESS_TIMEZONE: zone }).BUSINESS_TIMEZONE).toBe(zone);
    });

    it.each(['Mars/Olympus_Mons', 'Mexico City', 'not a zone'])('rejects the unknown time zone %s', (zone) => {
        expect(() => validateEnv({ ...requiredVars, BUSINESS_TIMEZONE: zone })).toThrow(/BUSINESS_TIMEZONE/);
    });

    it.each(['+05:00', '-06:00', '+0530', '5', '0'])(
        'rejects the UTC offset %s, which PostgreSQL reads reversed',
        (zone) => {
            expect(() => validateEnv({ ...requiredVars, BUSINESS_TIMEZONE: zone })).toThrow(
                /BUSINESS_TIMEZONE.*IANA.*America\/Mexico_City/,
            );
        },
    );

    it('defaults both production gates to false and parses them as booleans', () => {
        const defaults = validateEnv(requiredVars);
        expect(defaults.ALLOW_MOCK_PAYMENTS).toBe(false);
        expect(defaults.SEED_DEVELOPMENT_DATA).toBe(false);

        const enabled = validateEnv({ ...requiredVars, ALLOW_MOCK_PAYMENTS: 'true', SEED_DEVELOPMENT_DATA: 'true' });
        expect(enabled.ALLOW_MOCK_PAYMENTS).toBe(true);
        expect(enabled.SEED_DEVELOPMENT_DATA).toBe(true);
    });

    it.each(['ALLOW_MOCK_PAYMENTS', 'SEED_DEVELOPMENT_DATA'])('rejects a %s that is not true or false', (name) => {
        expect(() => validateEnv({ ...requiredVars, [name]: '1' })).toThrow(new RegExp(name));
    });

    it('leaves SEED_POS_API_KEY optional for the API', () => {
        expect(validateEnv(requiredVars).SEED_POS_API_KEY).toBeUndefined();
        expect(validateEnv({ ...requiredVars, SEED_POS_API_KEY: 'dev-pos-key-0123456789' }).SEED_POS_API_KEY).toBe(
            'dev-pos-key-0123456789',
        );
    });

    it('rejects a SEED_POS_API_KEY shorter than 16 characters', () => {
        expect(() => validateEnv({ ...requiredVars, SEED_POS_API_KEY: 'short' })).toThrow(/SEED_POS_API_KEY/);
    });
});
