import { describe, expect, it } from 'vitest';
import { NodeEnvironment } from '../../config/env.validation.js';
import { SeedDecision, decideSeedRun } from './seed-gating.js';

describe('decideSeedRun', () => {
    it.each(Object.values(NodeEnvironment))('skips in %s unless SEED_DEVELOPMENT_DATA is true', (nodeEnv) => {
        expect(decideSeedRun({ NODE_ENV: nodeEnv, SEED_DEVELOPMENT_DATA: false })).toBe(SeedDecision.Skip);
    });

    it.each([NodeEnvironment.Development, NodeEnvironment.Test])('runs in %s when the flag is true', (nodeEnv) => {
        expect(decideSeedRun({ NODE_ENV: nodeEnv, SEED_DEVELOPMENT_DATA: true })).toBe(SeedDecision.Run);
    });

    it('runs with a warning in production when the flag is true', () => {
        expect(decideSeedRun({ NODE_ENV: NodeEnvironment.Production, SEED_DEVELOPMENT_DATA: true })).toBe(
            SeedDecision.RunInProduction,
        );
    });
});
