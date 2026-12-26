import type { AgentMessage } from '@vertesia/common';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { isProposalClosed, sendProposalResponse } from './ModernAgentOutput/requestInputMessages';

type SendMessage = (message: string, metadata?: Record<string, unknown>) => void;

/** The messages of the conversation, which tell whether a question in the agent's text still waits for an answer. */
const ConversationMessagesContext = createContext<readonly AgentMessage[]>([]);

export const ConversationMessagesProvider = ConversationMessagesContext.Provider;

interface ProposalMessage {
    message: AgentMessage;
    onSendMessage?: SendMessage;
}

const ProposalMessageContext = createContext<ProposalMessage | null>(null);

/** Names the message that the `askuser` and `proposal` fences inside belong to. */
export function ProposalMessageProvider({
    message,
    onSendMessage,
    children,
}: ProposalMessage & { children: ReactNode }) {
    const value = useMemo(() => ({ message, onSendMessage }), [message, onSendMessage]);
    return <ProposalMessageContext.Provider value={value}>{children}</ProposalMessageContext.Provider>;
}

export interface ProposalState {
    /** The question no longer takes an answer. */
    closed: boolean;
    respond: (response: string) => void;
}

/** The state of the fence with this code, or null outside a message of a conversation. */
export function useProposalState(code: string): ProposalState | null {
    const context = useContext(ProposalMessageContext);
    const messages = useContext(ConversationMessagesContext);
    return useMemo(() => {
        if (!context) return null;
        const { message, onSendMessage } = context;
        return {
            closed: !onSendMessage || isProposalClosed(message, code, messages),
            respond: (response) => sendProposalResponse(onSendMessage, message, code, response),
        };
    }, [context, messages, code]);
}
