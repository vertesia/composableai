import { Button } from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useUITranslation } from '@vertesia/ui/i18n';
import { BarChart3, Code, Download, FileText, GitBranch, Image, Link, MessageSquare, Table } from 'lucide-react';
import React from 'react';

export type CodeBlockType =
    'chart' | 'mermaid' | 'proposal' | 'code' | 'image' | 'link' | 'expand' | 'table' | 'markdown' | 'fusion-fragment';

export interface CodeBlockPlaceholderProps {
    /** The type of content being loaded */
    type: CodeBlockType;
    /** Optional error message to display */
    error?: string;
    /** Callback to retry loading */
    onRetry?: () => void;
    /** Optional custom message */
    message?: string;
    /** Height hint for the placeholder (default varies by type) */
    height?: number;
}

/** What the placeholder calls the content: the end of its `markdown.loading` and `markdown.loadFailed` keys. */
type ContentName = 'chart' | 'diagram' | 'options' | 'code' | 'image' | 'link' | 'content' | 'table' | 'fragment';

const TYPE_CONFIG: Record<CodeBlockType, { icon: React.ElementType; name: ContentName; defaultHeight: number }> = {
    chart: { icon: BarChart3, name: 'chart', defaultHeight: 200 },
    mermaid: { icon: GitBranch, name: 'diagram', defaultHeight: 150 },
    proposal: { icon: MessageSquare, name: 'options', defaultHeight: 100 },
    code: { icon: Code, name: 'code', defaultHeight: 80 },
    image: { icon: Image, name: 'image', defaultHeight: 150 },
    link: { icon: Link, name: 'link', defaultHeight: 24 },
    expand: { icon: Download, name: 'content', defaultHeight: 100 },
    table: { icon: Table, name: 'table', defaultHeight: 150 },
    markdown: { icon: FileText, name: 'content', defaultHeight: 100 },
    'fusion-fragment': { icon: Code, name: 'fragment', defaultHeight: 150 },
};

/**
 * Placeholder component shown while code blocks are loading.
 * Provides visual feedback and error states with retry capability.
 */
export function CodeBlockPlaceholder({ type, error, onRetry, message, height }: CodeBlockPlaceholderProps) {
    const { t } = useUITranslation();
    const config = TYPE_CONFIG[type];
    const displayHeight = height ?? config.defaultHeight;
    const isInline = type === 'link';

    if (error) {
        return (
            <div
                className={`flex items-center gap-2 rounded border border-destructive/30 bg-destructive/5 text-destructive ${
                    isInline ? 'inline-flex px-2 py-1 text-sm' : 'p-4'
                }`}
                style={!isInline ? { minHeight: displayHeight } : undefined}
            >
                <span className="text-destructive">{t(`markdown.loadFailed.${config.name}`)}</span>
                {onRetry && (
                    <Button
                        variant="unstyled"
                        onClick={onRetry}
                        className="ms-2 rounded bg-destructive/10 px-2 py-1 text-xs hover:bg-destructive/20 transition-colors text-destructive"
                    >
                        {t('agent.retry')}
                    </Button>
                )}
            </div>
        );
    }

    const IconComponent = config.icon;

    if (isInline) {
        return (
            <span className="inline-flex items-center gap-1 text-muted animate-pulse">
                <IconComponent className="h-3 w-3" />
                <span>{message || t(`markdown.loading.${config.name}`)}</span>
            </span>
        );
    }

    return (
        <div
            className="flex flex-col items-center justify-center gap-3 rounded border border-border bg-muted/30 animate-pulse"
            style={{ minHeight: displayHeight }}
        >
            <IconComponent className="h-8 w-8 text-muted" />
            <span className="text-sm text-muted">{message || t(`markdown.loading.${config.name}`)}</span>
            <div className="flex gap-1">
                {[...Array(3)].map((_, i) => (
                    <div
                        key={`dot-${i}`}
                        className="h-2 w-2 rounded-full bg-muted animate-bounce"
                        style={{ animationDelay: `${i * 150}ms` }}
                    />
                ))}
            </div>
        </div>
    );
}

function RawContent({ children }: { children: string }) {
    const { t } = useUITranslation();
    return (
        <details className="text-sm">
            <summary className="cursor-pointer text-muted hover:text-foreground">
                {t('markdown.showRawContent')}
            </summary>
            <pre className="mt-2 overflow-x-auto rounded bg-muted/50 p-2 text-xs">
                <code>{children}</code>
            </pre>
        </details>
    );
}

/**
 * Error boundary for code block rendering.
 * Catches rendering errors and displays a fallback UI.
 */
interface CodeBlockErrorBoundaryProps {
    children: React.ReactNode;
    type: CodeBlockType;
    fallbackCode?: string;
    onError?: (error: Error) => void;
}

interface CodeBlockErrorBoundaryState {
    hasError: boolean;
    error?: Error;
}

export class CodeBlockErrorBoundary extends React.Component<CodeBlockErrorBoundaryProps, CodeBlockErrorBoundaryState> {
    constructor(props: CodeBlockErrorBoundaryProps) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError(error: Error): CodeBlockErrorBoundaryState {
        return { hasError: true, error };
    }

    componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
        console.error(`CodeBlock rendering error (${this.props.type}):`, error, errorInfo);
        this.props.onError?.(error);
    }

    handleRetry = () => {
        this.setState({ hasError: false, error: undefined });
    };

    render() {
        if (this.state.hasError) {
            const { type, fallbackCode } = this.props;
            return (
                <div className="space-y-2">
                    <CodeBlockPlaceholder
                        type={type}
                        error={
                            this.state.error?.message ||
                            i18nInstance.getFixedT(null, NAMESPACE)('markdown.error.renderingFailed')
                        }
                        onRetry={this.handleRetry}
                    />
                    {fallbackCode && <RawContent>{fallbackCode}</RawContent>}
                </div>
            );
        }

        return this.props.children;
    }
}
