import type { ToolDefinition, ToolUse } from '@llumiverse/common';
import type { VertesiaClient } from '@vertesia/client';
import type {
    AgentToolDefinition,
    AuthTokenPayload,
    AppEventHookDelivery as CommonAppEventHookDelivery,
    AppEventHookPayload as CommonAppEventHookPayload,
    AppEventSubscriptionDefinition as CommonAppEventSubscriptionDefinition,
    MCPToolAnnotations,
    ProjectConfiguration,
    RenderingTemplateDefinition,
    ToolExecutionMetadata,
    ToolResult,
    ToolResultContent,
    ToolResultMeta,
} from '@vertesia/common';
import type { ToolScratch } from './scratch.js';

export type { ToolExecutionMetadata };
export type AppEventSubscriptionDefinition = CommonAppEventSubscriptionDefinition;
export type AppEventHookDelivery = CommonAppEventHookDelivery;
export type AppEventHookPayload = CommonAppEventHookPayload;

export type ICollection<T = object> = CollectionProperties & Iterable<T>;

export interface CollectionProperties {
    /**
     * A kebab case collection name. Must only contains alphanumeric and dash characters,
     * The name can be used to generate the path where the collection is exposed.
     * Example: my-collection
     */
    name: string;
    /**
     * Optional title for UI display.
     * If not provided the pascal case version of the name will be used
     */
    title?: string;
    /**
     * Optional icon for UI display
     */
    icon?: string;
    /**
     * A short description
     */
    description?: string;
}

export interface ToolExecutionContext {
    /**
     * The raw JWT token to the tool execution request
     */
    token: string;
    /**
     * The decoded JWT token
     */
    payload: AuthTokenPayload;
    /**
     * Vertesia client factory using the current auth token.
     * @returns a vertesia client instance
     */
    getClient: () => Promise<VertesiaClient>;
    /**
     * Temporary storage private to this request, with the same behavior in the Vertesia sandbox and on
     * Node hosts (localhost, Vercel). Discarded when the request ends.
     */
    scratch: ToolScratch;
}

export type AppLifecycleHookName = 'install' | 'uninstall';

export interface AppLifecycleHookContext extends ToolExecutionContext {
    /** Metadata supplied by Studio for this installation lifecycle call. */
    metadata: ToolExecutionMetadata;
}

export interface AppLifecycleHookResult {
    message?: string;
    data?: Record<string, unknown>;
}

// biome-ignore lint/suspicious/noConfusingVoidType: lifecycle hooks may complete without a response body.
export type AppLifecycleHook = (context: AppLifecycleHookContext) => Promise<void | AppLifecycleHookResult>;

export interface AppLifecycleHookDefinition {
    kind: 'lifecycle';
    name: AppLifecycleHookName;
    handler: AppLifecycleHook;
}

export type AppEventHookContext = ToolExecutionContext;
export type AppEventHookResult = AppLifecycleHookResult;

export type AppEventHook = (
    payload: AppEventHookPayload,
    context: AppEventHookContext,
) => Promise<AppEventHookResult> | Promise<void>;

export interface AppEventHookDefinition {
    kind: 'event';
    /** Kebab-case URL-safe name. The lifecycle names install and uninstall are reserved. */
    name: string;
    description?: string;
    handler: AppEventHook;
}

/** App-owned hook definitions aggregated from active application modules. */
export type AppHookDefinition = AppLifecycleHookDefinition | AppEventHookDefinition;

export interface AppLifecycleHookPayload {
    metadata?: ToolExecutionMetadata;
}

export interface ToolExecutionResult extends ToolResultContent {
    /**
     * Medata can be used to return more info on the tool execution like stats or user messages.
     */
    meta?: ToolResultMeta;
}

export interface ToolExecutionResponse extends ToolExecutionResult, ToolResult {
    /**
     * The tool use id of the tool use request. For traceability.
     */
    tool_use_id: string;
}

export interface ToolExecutionResponseError {
    /**
     * The tool use id of the tool use request. For traceability.
     */
    tool_use_id: string;
    /**
     * The http status code
     */
    status: number;
    /**
     * the error message
     */
    error: string;
    /**
     * Additional context information
     */
    data?: Record<string, unknown>;
}

export interface ToolExecutionPayload<ParamsT extends object = object> {
    tool_use: ToolUse<ParamsT>;
    /**
     * Optional metadata related to the current execution request
     */
    metadata?: ToolExecutionMetadata;
}

export type ToolFn<ParamsT extends object = object> = (
    payload: ToolExecutionPayload<ParamsT>,
    context: ToolExecutionContext,
) => Promise<ToolExecutionResult>;

/**
 * Approval behavior class for a tool.
 *
 * - `read_only`: reads or inspects state without changing Vertesia, external systems, or user-visible artifacts.
 * - `side_effecting`: can create, update, delete, send, execute, schedule, or otherwise change state.
 * - `control`: affects agent control flow or tool availability, not user data or external systems.
 * - `requires_confirmation`: high-impact action that must ask the user even in interactive full-control mode.
 */
export type ToolApprovalClassification = 'read_only' | 'side_effecting' | 'control' | 'requires_confirmation';

export interface ToolUseContext {
    project_id?: string;
    account_id?: string;
    project_name?: string;
    project_ns?: string;
    configuration?: ProjectConfiguration;
    vars?: Record<string, unknown>;
}

export interface Tool<ParamsT extends object = object> extends ToolDefinition {
    run(payload: ToolExecutionPayload<ParamsT>, context: ToolExecutionContext): Promise<ToolExecutionResult>;
    /**
     * Whether this tool is available by default.
     * - true/undefined: Tool is always available to agents
     * - false: Tool is only available when activated by a skill's tools
     */
    default?: boolean;

    /**
     * MCP-style annotations (destructiveHint, readOnlyHint, etc). Propagated
     * into the AgentToolDefinition on catalog / package responses.
     */
    annotations?: MCPToolAnnotations;

    /**
     * Internal approval classification used by interactive agent approval modes.
     * Use `requires_confirmation` for actions that must prompt even in full-control mode.
     * Remote/MCP tools can omit this and rely on annotations.
     */
    approval_class?: ToolApprovalClassification;

    /**
     * Names of the project tool secrets this tool reads from `payload.metadata.secrets`. The platform sends only
     * these, and refuses the call before sending it while one is missing or not shared with the app.
     */
    required_secrets?: string[];

    /**
     * Optional filter to check if the tool is enabled for the given project configuration.
     * This can be used to dynamically enable/disable tools based on project settings, environment variables, or any other logic.
     * If no filter is provided, the tool will be enabled by default.
     * @param payload
     * @returns
     */
    isEnabled?: (payload: ToolUseContext) => boolean;

    /**
     * Declares which parameter carries the *name of another tool*. See {@link ToolDispatchDescriptor}.
     */
    dispatch?: ToolDispatchDescriptor;
}

/**
 * Which parameter of a tool carries the name of another tool.
 *
 * JSON Schema types such a field as `string`, so every phantom name validates against it. Naming
 * the field here lets build-time validation resolve those names against the registry; without it
 * the mistake surfaces only when an agent attempts the call and the server rejects it.
 *
 * Purely descriptive — nothing reads it at runtime. `@dglabs/workflows` and the skill-markdown
 * checker each declare a structural twin, since neither can depend on this package.
 */
export interface ToolDispatchDescriptor {
    /**
     * Path to the parameter holding the tool name, using dots for nesting and `[]` for arrays.
     * Examples: `tool_name`, `allowed_tools[]`, `agent_runner_options.tool_names[]`.
     */
    field: string;
    /**
     * Path to the parameter holding the input forwarded to the dispatched tool, if any.
     * When set, examples can also be validated against the *dispatched* tool's schema.
     */
    inputField?: string;
    /** Tool names this dispatcher refuses at runtime. Referencing one is an error. */
    deny?: readonly string[];
    /**
     * True when the runtime strips a leading `+` or `-` before resolving the name — the selection
     * prefixes that add to, or remove from, the default toolset.
     */
    stripsSelectionPrefix?: boolean;
}

/**
 * The interface that should be returned when requesting a collection endpoint using a GET
 */
export interface ToolCollectionDefinition {
    title: string;
    description: string;
    src: string;
    tools: AgentToolDefinition[];
}

export type { ToolDefinition };

/**
 * The details of a connection to a MCP server - including the server URL and an authentication token
 */
export interface MCPConnectionDetails {
    /**
     * The mcp server name. It will be used to prefix tool names.
     */
    name: string;
    /**
     * The target mcp server URL
     */
    url: string;
    /**
     * The bearer authentication token to use when connecting to the mcp server.
     * If an empty string no authentication will be done
     */
    token: string;
    /**
     * Optional additional HTTP headers to include with requests to the MCP server.
     * Merged with the Authorization header derived from the token.
     */
    headers?: Record<string, string>;
}

// ================== Template Types ==================

export type { RenderingTemplateDefinition };

// ================== Skill Types ==================

/**
 * Content type for skill instructions
 */
export type SkillContentType = 'md' | 'jst';

/**
 * Context triggers for auto-injection of skills
 */
export interface SkillContextTriggers {
    /**
     * Keywords in user input that should trigger this skill
     */
    keywords?: string[];
    /**
     * If these tools are being used, suggest this skill
     */
    tool_names?: string[];
    /**
     * Regex patterns to match against input data
     */
    data_patterns?: string[];
}

/**
 * Execution configuration for skills that need code execution
 */
export interface SkillExecution {
    /**
     * The programming language for execution
     */
    language: string;
    /**
     * Required packages to install
     */
    packages?: string[];
    /**
     * System-level packages to install (e.g., apt-get packages)
     */
    system_packages?: string[];
    /**
     * Code template to execute
     */
    template?: string;
}

/**
 * Skill definition - parsed from SKILL.md or SKILL.jst
 */
export interface SkillDefinition {
    /**
     * Unique skill name (kebab-case)
     */
    name: string;
    /**
     * Display title
     */
    title?: string;
    /**
     * Short description for discovery
     */
    description: string;
    /**
     * The skill instructions (markdown or JST template)
     */
    instructions: string;
    /**
     * Content type: 'md' for static markdown, 'jst' for dynamic templates
     */
    content_type: SkillContentType;
    /**
     * JSON Schema for skill input parameters.
     * Used when skill is exposed as a tool.
     */
    input_schema?: {
        type: 'object';
        properties?: Record<string, unknown>;
        required?: string[];
    };
    /**
     * Context triggers for auto-injection
     */
    context_triggers?: SkillContextTriggers;
    /**
     * Execution configuration for code-based skills
     */
    execution?: SkillExecution;
    /**
     * Tool names this skill enables (unlocks) when called. Matches the
     * `tools:` key used in SKILL.md frontmatter.
     */
    tools?: string[];
    /**
     * Scripts bundled with this skill (synced to sandbox when skill is used)
     */
    scripts?: string[];
    /**
     * Agent Skills resource files from the skill's `scripts/`, `references/` and `assets/` directories, as
     * paths relative to the skill directory (e.g. `scripts/extract.py`). They are synced to the sandbox
     * under the skill's directory with these relative paths.
     */
    files?: string[];
    /** Build-time directory under `skill-files/`, independent of a runtime name override. Defaults to `name`. */
    files_namespace?: string;
    /**
     * License from the Agent Skills `license` frontmatter field.
     */
    license?: string;
    /**
     * Environment requirements from the Agent Skills `compatibility` frontmatter field.
     */
    compatibility?: string;
    /**
     * Arbitrary key-value metadata from the Agent Skills `metadata` frontmatter field.
     */
    metadata?: Record<string, string>;
    /**
     * Tools named by the Agent Skills `allowed-tools` frontmatter field, which is experimental in the
     * spec and not supported by Vertesia. Informational only: unlike `tools`, these names are not
     * resolved and never unlock a tool.
     */
    allowed_tools?: string[];
    /**
     * The name of the widgets provided by this skill (if any)
     * The name will be used to load the widget dynamically from the agent chat
     * and must match the code block language returned by the LLM (e.g., ```my-widget)
     * which will be rendered using the widget.
     * The widget file must be located in the skill directory under the name {{widget-name}}.tsx.
     */
    widgets?: string[];

    /**
     * Optional filter to check if the tool is enabled for the given project configuration.
     * This can be used to dynamically enable/disable tools based on project settings, environment variables, or any other logic.
     * If no filter is provided, the tool will be enabled by default.
     * @param payload
     * @returns
     */
    isEnabled?: (payload: ToolUseContext) => boolean;
}

/**
 * Skill execution payload
 */
export interface SkillExecutionPayload {
    /**
     * The skill name to execute
     */
    skill_name: string;
    /**
     * Data context for JST template rendering
     */
    data?: Record<string, unknown>;
    /**
     * Whether to execute the code template (if present)
     */
    execute?: boolean;
}

/**
 * Skill execution result
 */
export interface SkillExecutionResult {
    /**
     * The skill name
     */
    name: string;
    /**
     * Rendered instructions
     */
    instructions: string;
    /**
     * Execution output (if execute=true and skill has code template)
     */
    execution_result?: {
        output: string;
        files?: string[];
        is_error: boolean;
    };
}

/**
 * Skill collection definition - returned by GET endpoint
 */
export interface SkillCollectionDefinition {
    name: string;
    title: string;
    description: string;
    skills: SkillDefinition[];
}
