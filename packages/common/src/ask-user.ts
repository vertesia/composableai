import type { ResponseAction } from './response-schema.js';

/**
 * Types for ask_user tool UX configuration.
 * These types enable the model to transmit structured UX parameters
 * that render as interactive widgets instead of plain text.
 */

/** Option for user selection in ask_user widget */
export interface AskUserOption {
    /** Unique identifier returned when this option is selected */
    id: string;
    /** Display text for the option */
    label: string;
    /** Optional tooltip/description shown on hover */
    description?: string;
}

/** Identifies an MCP server the user is asked to connect to (request_mcp_connection). */
export interface McpConnectUxConfig {
    /** The app installation id owning the collection (used for the OAuth flow). */
    app_install_id: string;
    /** The MCP tool-collection id. */
    collection_id: string;
    /** Human-readable server name shown in the prompt. */
    name: string;
    /**
     * The scope the server refused a tool call for (`insufficient_scope`). The user is already connected, so the
     * prompt asks them to reconnect and grant it.
     */
    required_scope?: string;
    /** The tool the server refused for `required_scope`. */
    refused_tool?: string;
}

/** Optional free-form response rendered alongside predefined options. */
interface AskUserFreeResponseConfig {
    /** Placeholder text for the input. */
    placeholder?: string;
    /** Label for the submit button. */
    submit_label?: string;
    /** Extra metadata sent with the user input signal when submitted. */
    metadata?: Record<string, unknown>;
}

/** UX configuration for ask_user / request_mcp_connection messages */
export interface AskUserUxConfig {
    /** Predefined options for the user to select from */
    options?: AskUserOption[];
    /** Visual style variant */
    variant?: 'default' | 'warning' | 'info' | 'success';
    /** Allow selecting multiple options (renders checkboxes instead of buttons) */
    multiSelect?: boolean;
    /**
     * Render a free-form response input. When options are also present, this is
     * treated as an alternate response path.
     */
    free_response?: AskUserFreeResponseConfig;
    /**
     * Renders an MCP "Connect" button instead of plain options. Set by the
     * request_mcp_connection tool when the agent needs the user to connect a server.
     */
    mcp_connect?: McpConnectUxConfig;
}

/** Message details structure for REQUEST_INPUT messages with UX config */
export interface AskUserMessageDetails extends Record<string, unknown> {
    /** Stable identifier used to correlate this prompt with the user's persisted response. */
    request_id?: string;
    /**
     * When the agent stops waiting for an answer (ISO 8601 date-time). Absent when the prompt does not expire, and on
     * prompts from before this field.
     */
    expires_at?: string;
    /**
     * What the answer looks like: a JSON Schema of the subset `parseResponseSchema` reads. A client that shows the form
     * answers with `content`; any other shows the message, which lists the fields, and answers with text.
     */
    response_schema?: Record<string, unknown>;
    /** The question without that list of fields, to show above the form. */
    prompt?: string;
    /** UX configuration for rendering the ask_user widget */
    ux?: AskUserUxConfig;
}

/** The structured side of an answer to a question. The answer's message always holds it as readable text too. */
export interface StructuredResponse {
    /** Left out by clients that only send text. */
    action?: ResponseAction;
    /** The answer as the question's `response_schema` describes it, with `action: 'accept'`. */
    content?: Record<string, unknown>;
}

/** Metadata carried by a user response to a structured REQUEST_INPUT message. */
export interface RequestInputResponseMetadata extends StructuredResponse {
    /** Stable identifier copied from the REQUEST_INPUT message. */
    request_id: string;
}
