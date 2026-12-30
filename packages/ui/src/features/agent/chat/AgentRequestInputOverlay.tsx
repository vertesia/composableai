import type { McpConnectUxConfig, StructuredResponse } from '@vertesia/common';
import { Button, VTooltip } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { ChevronDown, ChevronUp, XIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ResponseFormDrafts } from '../../../widgets/form/ResponseSchemaForm.js';
import { useAcknowledgeOnRender } from '../../notifications/NotificationAcknowledgement.js';
import { McpStepUpButton } from '../../oauth/McpStepUpButton.js';
import { RemoteMcpConnectionButton } from '../../oauth/RemoteMcpConnectionButton.js';
import { ComposerOverlay, ComposerOverlayQuestion } from './ComposerOverlay';
import { getRequestInputOccurrence } from './ModernAgentOutput/notificationAcknowledgement.js';
import {
    getAgentMessageText,
    getRequestInputDisplayText,
    getRequestInputExpiry,
    getRequestInputMessageKey,
    getRequestInputResolutionKey,
    getRequestInputResponseMetadata,
    getRequestInputUx,
    getToolApprovalResponseMetadata,
    type RequestInputMessageWithUx,
    sendRequestInputResponse,
} from './ModernAgentOutput/requestInputMessages';
import { requestInputFormFor } from './RequestInputForm';
import { toolApprovalArgumentsFor } from './ToolApprovalArguments';
import { toolApprovalEditActionFor } from './ToolApprovalEditAction';

export interface AgentRequestInputOverlayProps {
    message?: RequestInputMessageWithUx;
    onSendMessage?: (message: string, metadata?: Record<string, unknown>) => void;
    /** Called after the user connects the MCP server requested by request_mcp_connection. */
    onMcpConnected?: (cfg: McpConnectUxConfig, metadata?: Record<string, unknown>) => void;
    isLoading?: boolean;
    disabled?: boolean;
    /**
     * Show the pending question without any way to answer it, for a viewer who may read the run but
     * not signal it. Unlike `disabled`, which greys the controls out while the run cannot take input
     * right now, this renders no options, text field or connect button at all.
     */
    readOnly?: boolean;
    className?: string;
    /**
     * What was typed in the form of each question, by `getRequestInputMessageKey`. A conversation passes it to bring the
     * values back when the answer could not be sent, or when another question took the place of this one for a while.
     */
    formDrafts?: Map<string, ResponseFormDrafts>;
    /** The agent run asking, so a store mounted by the host app can mark the question's notification read. */
    agentRunId?: string;
}

interface McpRequestInputControlsProps {
    mcpConnect: McpConnectUxConfig;
    onMcpConnected?: (cfg: McpConnectUxConfig) => void;
    onDecline: () => void;
    disabled: boolean;
}

function McpRequestInputControls({ mcpConnect, onMcpConnected, onDecline, disabled }: McpRequestInputControlsProps) {
    const { client } = useUserSession();
    const { t } = useUITranslation();

    const decline = (
        <Button variant="ghost" size="sm" onClick={onDecline} disabled={disabled}>
            <XIcon className="size-4" />
            <span>{t('mcpOAuth.decline')}</span>
        </Button>
    );

    // A step-up: the user is connected, so the agent resumes once the reconnect completes, whether or not the
    // authorization server granted the scope. The agent learns which on its next call.
    if (mcpConnect.required_scope) {
        return (
            <div className="flex shrink-0 items-center justify-end gap-2">
                <McpStepUpButton
                    appId={mcpConnect.app_install_id}
                    collectionId={mcpConnect.collection_id}
                    collectionName={mcpConnect.name}
                    requiredScope={mcpConnect.required_scope}
                    refusedTool={mcpConnect.refused_tool}
                    onGranted={() => onMcpConnected?.(mcpConnect)}
                    disabled={disabled}
                />
                {decline}
            </div>
        );
    }

    return (
        <div className="flex shrink-0 items-center justify-end gap-2">
            <RemoteMcpConnectionButton
                appId={mcpConnect.app_install_id}
                collectionId={mcpConnect.collection_id}
                collectionName={mcpConnect.name}
                variant="default"
                onAuthChange={() => {
                    // useOAuthPopup fires onComplete even on cancel/popup-close, so only
                    // resume the agent once the connection is actually authenticated.
                    void client.remoteMcpConnections
                        .getCollectionStatus(mcpConnect.app_install_id, mcpConnect.collection_id)
                        .then((status) => {
                            if (status.authenticated) onMcpConnected?.(mcpConnect);
                        })
                        .catch(() => {
                            /* status check failed — do not resume */
                        });
                }}
                readOnly={disabled}
            />
            {decline}
        </div>
    );
}

export function AgentRequestInputOverlay(props: AgentRequestInputOverlayProps) {
    if (!props.message) return null;

    return (
        <PendingRequestInputOverlay
            {...props}
            message={props.message}
            key={`${props.message.workflow_run_id}:${getRequestInputResolutionKey(props.message)}`}
        />
    );
}

function PendingRequestInputOverlay({
    message,
    onSendMessage,
    onMcpConnected,
    isLoading = false,
    disabled = false,
    readOnly = false,
    className,
    agentRunId,
    formDrafts,
}: AgentRequestInputOverlayProps & { message: RequestInputMessageWithUx }) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    const overlayRef = useRef<HTMLDivElement>(null);
    useAcknowledgeOnRender(getRequestInputOccurrence(agentRunId, message), overlayRef);
    const [isCollapsed, setIsCollapsed] = useState(false);
    const contentId = useId();
    const toggleLabel = isCollapsed ? t('agent.showQuestions') : t('agent.hideQuestions');

    const uxConfig = getRequestInputUx(message, t);
    const options = uxConfig.options ?? [];
    const mcpConnect = uxConfig.mcp_connect;
    const freeResponse = uxConfig.free_response;
    const isDisabled = disabled || isLoading || !onSendMessage;
    const displayText = getRequestInputDisplayText(message, t);
    const send = (value: string, metadata?: Record<string, unknown>, response?: StructuredResponse) => {
        if (isDisabled) return;
        sendRequestInputResponse(onSendMessage, message, value, metadata, response);
    };
    const messageKey = getRequestInputMessageKey(message);
    const form = requestInputFormFor(message, (text, response) => send(text, undefined, response), {
        disabled: isDisabled,
        // The overlay is pinned to the bottom: a form taller than the window would lose its top.
        fieldsClassName: '-mx-1 max-h-[40dvh] overflow-y-auto overscroll-contain p-1',
        initialDrafts: formDrafts?.get(messageKey),
        onDraftsChange: (drafts) => formDrafts?.set(messageKey, drafts),
    });
    const expiresAt = getRequestInputExpiry(message);

    const collapseButton = (
        <VTooltip description={toggleLabel} asChild>
            <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                aria-label={toggleLabel}
                aria-expanded={!isCollapsed}
                aria-controls={contentId}
                onClick={() => setIsCollapsed((collapsed) => !collapsed)}
            >
                {isCollapsed ? (
                    <ChevronUp className="size-4" aria-hidden="true" />
                ) : (
                    <ChevronDown className="size-4" aria-hidden="true" />
                )}
            </Button>
        </VTooltip>
    );

    if (readOnly) {
        return (
            <ComposerOverlay ref={overlayRef} className={className} data-agent-request-input-overlay>
                <ComposerOverlayQuestion
                    // Without the form, the message itself says what the agent asks for.
                    question={form ? getAgentMessageText(message) : displayText}
                    description={t('agent.requestInputReadOnly')}
                    variant={uxConfig.variant}
                    body={toolApprovalArgumentsFor(message)}
                />
            </ComposerOverlay>
        );
    }

    return (
        <ComposerOverlay ref={overlayRef} className={className} data-agent-request-input-overlay>
            {mcpConnect ? (
                <div className="mx-auto w-full max-w-3xl px-3 py-3">
                    <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1 text-sm leading-6 text-foreground/85">{displayText}</div>
                        {collapseButton}
                    </div>
                    <div id={contentId} hidden={isCollapsed}>
                        <McpRequestInputControls
                            mcpConnect={mcpConnect}
                            onMcpConnected={(cfg) => onMcpConnected?.(cfg, getRequestInputResponseMetadata(message))}
                            onDecline={() => send(t('agent.mcpDeclinedMessage', { name: mcpConnect.name }))}
                            disabled={isDisabled}
                        />
                    </div>
                </div>
            ) : (
                <ComposerOverlayQuestion
                    question={displayText}
                    description={
                        form && expiresAt !== undefined
                            ? t('agent.requestInputExpiresAt', {
                                  date: formatDateTime(expiresAt),
                              })
                            : undefined
                    }
                    options={options}
                    variant={uxConfig.variant}
                    multiSelect={uxConfig.multiSelect}
                    allowFreeResponse={options.length === 0 || !!freeResponse}
                    placeholder={freeResponse?.placeholder ?? (form ? t('agent.typeDifferentResponse') : undefined)}
                    submitLabel={freeResponse?.submit_label}
                    onSelect={(optionId) => send(optionId, getToolApprovalResponseMetadata(message, optionId))}
                    onMultiSelect={(optionIds) => send(optionIds.join(', '))}
                    onSubmit={(value) => send(value, freeResponse?.metadata)}
                    body={form ?? toolApprovalArgumentsFor(message)}
                    extraActions={toolApprovalEditActionFor(message, send, isDisabled)}
                    isLoading={isDisabled}
                    headerAction={collapseButton}
                    responseControlsId={contentId}
                    responseControlsHidden={isCollapsed}
                />
            )}
        </ComposerOverlay>
    );
}
