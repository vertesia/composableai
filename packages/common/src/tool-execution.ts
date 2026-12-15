/**
 * Types for tool execution payloads shared between workflows and tool servers
 */

/**
 * Endpoint configuration that can override JWT-embedded endpoints
 */
export interface ToolEndpointOverrides {
    /**
     * Studio server URL
     */
    studio?: string;
    /**
     * Store/Zeno server URL
     */
    store?: string;
    /**
     * Token server URL
     */
    token?: string;
}

/**
 * Metadata passed with tool execution requests from workflows to tool servers
 */
export interface ToolExecutionMetadata {
    /**
     * Workflow run ID
     */
    run_id?: string;
    /**
     * Conversation storage ID for artifact operations
     */
    conversation_storage_id?: string;
    /**
     * App installation ID
     */
    app_install_id?: string;
    /**
     * App-specific settings
     */
    app_settings?: Record<string, unknown>;
    /**
     * The project's tool secrets this app is allowed to receive, by name. Present only on tool calls.
     * Never log this object or return a value in a tool result.
     */
    secrets?: Record<string, string>;
    /**
     * Endpoint overrides from workflow config (takes precedence over JWT endpoints)
     */
    endpoints?: ToolEndpointOverrides;
    /**
     * Additional metadata fields
     */
    [key: string]: unknown;
}
