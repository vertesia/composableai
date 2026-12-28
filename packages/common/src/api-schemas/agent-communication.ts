import { JSONSchemaSchema } from '@llumiverse/common/schemas';
import { z } from 'zod';
import { UserChannelSchema } from './interaction.js';
import { TaskFieldSchema } from './task.js';

export const EmailRouteDataSchema = z
    .strictObject({
        runId: z.string(),
        accountId: z.string(),
        projectId: z.string(),
        threadSubject: z.string().optional(),
        inReplyTo: z.string().optional(),
        references: z.array(z.string()).optional(),
        userEmail: z.string(),
        inboundDomain: z.string(),
    })
    .meta({ id: 'EmailRouteData' });

export const SendEmailRequestSchema = z
    .strictObject({
        to_email: z.string(),
        subject: z.string(),
        body: z.string(),
        agent_name: z.string(),
        from_name: z.string().optional(),
        run_id: z.string(),
        route_key: z.string().optional(),
        in_reply_to: z.string().optional(),
        references: z.array(z.string()).optional(),
        request_id: z.string().optional().meta({
            description:
                'The agent prompt this email asks. A reply to the email then answers only that prompt, not a newer one.',
        }),
    })
    .meta({ id: 'SendEmailRequest' });

export const SendEmailResponseSchema = z
    .strictObject({
        success: z.boolean(),
        email_id: z.string().optional(),
        message_id: z.string().optional(),
        route_key: z.string().optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'SendEmailResponse' });

export const ResolveEmailRouteRequestSchema = z
    .strictObject({ route_key: z.string() })
    .meta({ id: 'ResolveEmailRouteRequest' });

export const CreateEmailRouteRequestSchema = z
    .strictObject({
        run_id: z.string(),
        user_email: z.string(),
        thread_subject: z.string().optional(),
    })
    .meta({ id: 'CreateEmailRouteRequest' });

export const CreateEmailRouteResponseSchema = z
    .strictObject({
        route_key: z.string(),
        reply_to: z.string(),
        email_domain: z.string(),
    })
    .meta({ id: 'CreateEmailRouteResponse' });

export const EmailRouteResponseSchema = EmailRouteDataSchema.extend({ route_key: z.string() }).meta({
    id: 'EmailRouteResponse',
});

export const UpdateEmailRouteRequestSchema = EmailRouteDataSchema.pick({
    threadSubject: true,
    inReplyTo: true,
    references: true,
    userEmail: true,
})
    .partial()
    .meta({ id: 'UpdateEmailRouteRequest' });

export const UpdateEmailRouteResponseSchema = z
    .strictObject({ success: z.boolean(), route_key: z.string() })
    .meta({ id: 'UpdateEmailRouteResponse' });

export const ForwardEmailRequestSchema = z
    .strictObject({
        email: z.strictObject({
            from: z.string(),
            subject: z.string().optional(),
            text: z.string(),
            html: z.string().optional(),
            message_id: z.string().optional(),
            in_reply_to: z.string().optional().meta({
                description:
                    "The email's In-Reply-To header. When it names an email that asked an agent prompt, the reply answers only that prompt.",
            }),
        }),
        context: z.record(z.string(), z.unknown()).optional(),
        attachments: z
            .array(
                z.strictObject({
                    filename: z.string(),
                    content_type: z.string(),
                    size: z.number(),
                    download_url: z.string(),
                }),
            )
            .optional(),
    })
    .meta({ id: 'ForwardEmailRequest' });

export const ForwardEmailResponseSchema = z
    .strictObject({
        success: z.boolean(),
        run_id: z.string(),
        workflow_id: z.string(),
        route_key: z.string(),
    })
    .meta({ id: 'ForwardEmailResponse' });

export const PendingAskStatusSchema = z.enum(['pending', 'resolved', 'expired']).meta({ id: 'PendingAskStatus' });

export const ResponseActionSchema = z.enum(['accept', 'decline']).meta({
    id: 'ResponseAction',
    description: 'Whether the person answered the question or refused to.',
});

export const PendingAskDataSchema = z
    .strictObject({
        askId: z.string(),
        runId: z.string(),
        workflowId: z.string(),
        projectId: z.string(),
        accountId: z.string(),
        agentName: z.string(),
        questions: z.array(z.string()),
        timeoutHours: z.number(),
        userChannels: z.array(UserChannelSchema),
        createdAt: z.number(),
        expiresAt: z.number(),
        status: PendingAskStatusSchema,
        taskId: z.string().optional(),
        resolvedAt: z.number().optional(),
        response: z.string().optional(),
    })
    .meta({ id: 'PendingAskData' });

export const RegisterPendingAskRequestSchema = z
    .strictObject({
        runId: z.string().min(1),
        workflowId: z.string().min(1),
        agentName: z.string().min(1),
        questions: z.array(z.string()).min(1),
        timeoutHours: z
            .number()
            .positive()
            .optional()
            .meta({ description: 'Hours before the question expires; more than 0. Defaults to 48.' }),
        userChannels: z.array(UserChannelSchema),
        taskFields: z.array(TaskFieldSchema).optional(),
        responseSchema: JSONSchemaSchema.optional().meta({
            description:
                'The form that describes the answer: a JSON Schema for one flat object, with the keywords of an MCP ' +
                'elicitation form. Each property is a string (`minLength`, `maxLength`, `format` of email, uri, date ' +
                'or date-time), a number or integer (`minimum`, `maximum`), a boolean, one choice (`enum`, or `oneOf` ' +
                'of `{const, title}`) or several (an array whose `items` have `enum` or `anyOf`, with `minItems` and ' +
                '`maxItems`). Any other keyword is refused.',
        }),
        /**
         * Id of the REQUEST_INPUT message carrying this ask (the `ask_user` tool-use id), so a
         * notified client can open the exact prompt. Optional: workers built before this field
         * still validate against the component.
         */
        requestId: z.string().optional(),
    })
    .meta({ id: 'RegisterPendingAskRequest' });

export const RegisterPendingAskResponseSchema = z
    .strictObject({
        success: z.boolean(),
        askId: z.string().optional(),
        webhookSent: z.boolean().optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'RegisterPendingAskResponse' });

export const PendingAskDeliverySchema = z.enum(['deliver', 'already_delivered']).meta({
    id: 'PendingAskDelivery',
    description:
        'What the server does with the response. `deliver` sends it to the waiting agent, which then records the resolution itself. `already_delivered` states that the agent has the response, so the server records the resolution and closes the task that backs the question. When omitted, the server only records the resolution: the agent keeps waiting and the task stays open.',
});

export const ResolvePendingAskRequestSchema = z
    .strictObject({
        response: z.string().meta({
            description:
                'The answer as text. With `content` or a declined question it can be empty: the server then writes ' +
                'the text itself.',
        }),
        action: ResponseActionSchema.optional(),
        content: z
            .looseObject({})
            .meta({
                description:
                    'The answer as the response schema of the question describes it. Refused for a question without one.',
            })
            .optional(),
        delivery: PendingAskDeliverySchema.optional(),
    })
    .meta({ id: 'ResolvePendingAskRequest' });

export const ResolvePendingAskResponseSchema = z
    .strictObject({
        success: z.boolean(),
        webhookSent: z.boolean().optional(),
        waitDurationMs: z.number().optional(),
        error: z.string().optional(),
    })
    .meta({ id: 'ResolvePendingAskResponse' });

export const ListPendingAsksResponseSchema = z
    .strictObject({ asks: z.array(PendingAskDataSchema) })
    .meta({ id: 'ListPendingAsksResponse' });
