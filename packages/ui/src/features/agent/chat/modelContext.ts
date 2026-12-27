import { USER_INPUT_CONTEXT_MAX_BYTES, type UserInputContextItem } from '@vertesia/common';

/**
 * The context to send with a message, or nothing when the application gave none, failed to give it or gave more than
 * a message may carry: the message then goes without it instead of failing.
 */
export function readModelContext(
    getModelContext: (() => UserInputContextItem[] | undefined) | undefined,
): UserInputContextItem[] | undefined {
    let context: UserInputContextItem[] | undefined;
    let bytes: number;
    try {
        context = getModelContext?.();
        if (!context) return undefined;
        bytes = new TextEncoder().encode(JSON.stringify(context)).length;
    } catch (error: unknown) {
        console.warn('[ModernAgentConversation] getModelContext failed; sending the message without it', error);
        return undefined;
    }
    if (bytes <= USER_INPUT_CONTEXT_MAX_BYTES) return context;
    console.warn('[ModernAgentConversation] getModelContext is over the size limit; sending the message without it', {
        bytes,
        maxBytes: USER_INPUT_CONTEXT_MAX_BYTES,
    });
    return undefined;
}
