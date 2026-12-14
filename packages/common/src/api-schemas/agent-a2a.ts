import { z } from 'zod';

export const AgentA2AOptionsSchema = z
    .strictObject({
        enabled: z
            .boolean()
            .meta({
                description:
                    'Whether external A2A clients can delegate tasks to this agent through the A2A gateway. Absent means false.',
            })
            .optional(),
        interactive: z
            .boolean()
            .meta({
                description:
                    'Whether an A2A task stays open for follow-up messages after the agent answers. When false, the agent runs once: the task takes one message and ends completed with the answer as its result. Absent means false.',
            })
            .optional(),
    })
    .meta({ id: 'AgentA2AOptions', description: 'Exposure of an agent over the A2A protocol.' });
