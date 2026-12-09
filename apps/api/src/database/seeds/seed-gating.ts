import { type EnvironmentVariables, NodeEnvironment } from '../../config/env.validation.js';

export enum SeedDecision {
    Skip = 'skip',
    Run = 'run',
    RunInProduction = 'run_in_production',
}

/** The development seed runs only on an explicit opt-in, and running it in production is flagged for a warning. */
export function decideSeedRun(env: Pick<EnvironmentVariables, 'NODE_ENV' | 'SEED_DEVELOPMENT_DATA'>): SeedDecision {
    if (!env.SEED_DEVELOPMENT_DATA) {
        return SeedDecision.Skip;
    }
    return env.NODE_ENV === NodeEnvironment.Production ? SeedDecision.RunInProduction : SeedDecision.Run;
}
