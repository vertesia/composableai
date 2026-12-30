/**
 * ArtifactContentRenderer - Renders artifact content by type
 *
 * Supports rendering charts, tables, markdown, fusion fragments, and more.
 */

import { FusionFragmentHandler, FusionFragmentProvider } from '@vertesia/fusion-ux';
import { useUITranslation } from '@vertesia/ui/i18n';
import DOMPurify from 'dompurify';
import { type ReactElement, useMemo, useState } from 'react';
import type { VegaLiteChartSpec } from '../../features/agent/chat/AgentChart';
import { VegaLiteChart } from '../../features/agent/chat/VegaLiteChart';
import { useCodeBlockContext } from './CodeBlockContext';
import { CodeBlockErrorBoundary, CodeBlockPlaceholder } from './CodeBlockPlaceholder';
import { ExternalContentButton, ExternalImageGate } from './ExternalImageGate';
import { holdCssUrls, holdCssValueUrls, isHeldUrl } from './externalUrlPolicy';

// Render type mapping
export type ExpandRenderType =
    'chart' | 'vega-lite' | 'table' | 'markdown' | 'fusion-fragment' | 'mockup' | 'code' | 'image' | 'auto';

export interface ArtifactContentRendererProps {
    /** The fetched content (parsed JSON or string) */
    content: unknown;
    /** The explicit render type (from expand:type syntax) */
    renderType: ExpandRenderType;
    /** Artifact path (for display and type detection) */
    path: string;
    /** Run ID for nested artifact references */
    runId?: string;
    /** Content type detected from path */
    contentType?: 'json' | 'text' | 'binary';
}

/**
 * Auto-detect render type from content and path
 */
function autoDetectRenderType(
    content: unknown,
    path: string,
    contentType?: 'json' | 'text' | 'binary',
): ExpandRenderType {
    const ext = path.split('.').pop()?.toLowerCase();

    // SVG files → mockup renderer (inline SVG from text content)
    if (ext === 'svg') {
        return 'mockup';
    }

    // Image extensions (binary → rendered via URL)
    if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext || '')) {
        return 'image';
    }

    // Markdown
    if (ext === 'md') {
        return 'markdown';
    }

    // CSV as table
    if (ext === 'csv') {
        return 'table';
    }

    // JSON content - try to detect chart or table
    if (contentType === 'json' && typeof content === 'object' && content !== null) {
        const obj = content as Record<string, unknown>;

        // Check for Vega-Lite schema
        if (typeof obj.$schema === 'string' && obj.$schema.includes('vega')) {
            return 'vega-lite';
        }

        // Check for wrapped Vega-Lite
        if (obj.library === 'vega-lite' && 'spec' in obj) {
            return 'vega-lite';
        }

        // Check for fusion fragment template with data
        if ('template' in obj && 'data' in obj) {
            return 'fusion-fragment';
        }

        // Check for table data (array of objects)
        if (Array.isArray(content) && content.length > 0 && typeof content[0] === 'object') {
            return 'table';
        }
    }

    // Default to code
    return 'code';
}

function toVegaLiteSpec(content: unknown): VegaLiteChartSpec | null {
    if (typeof content !== 'object' || content === null) {
        return null;
    }

    const obj = content as Record<string, unknown>;

    if (obj.library === 'vega-lite' && 'spec' in obj && typeof obj.spec === 'object' && obj.spec !== null) {
        return obj as unknown as VegaLiteChartSpec;
    }

    if (typeof obj.$schema === 'string' && obj.$schema.includes('vega')) {
        return { library: 'vega-lite', spec: obj };
    }

    return null;
}

/**
 * Table renderer for array data or CSV
 */
function TableRenderer({ content }: { content: unknown }): ReactElement {
    const { t } = useUITranslation();
    const { headers, rows } = useMemo(() => {
        if (!Array.isArray(content) || content.length === 0) {
            return { headers: [], rows: [] };
        }

        // Extract headers from first object
        const first = content[0];
        if (typeof first !== 'object' || first === null) {
            return { headers: [], rows: [] };
        }

        const headers = Object.keys(first);
        const rows = content.map((row) =>
            headers.map((h) => {
                const val = (row as Record<string, unknown>)[h];
                if (val === null || val === undefined) return '';
                if (typeof val === 'object') return JSON.stringify(val);
                return String(val);
            }),
        );

        return { headers, rows };
    }, [content]);

    if (headers.length === 0) {
        return <CodeBlockPlaceholder type="table" error="No table data found" />;
    }

    return (
        <div className="overflow-x-auto">
            <table className="min-w-full text-sm border-collapse">
                <thead>
                    <tr className="border-b">
                        {headers.map((h) => (
                            <th key={h} className="px-3 py-2 text-start font-medium text-muted">
                                {h}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.slice(0, 100).map((row, i) => (
                        <tr key={`row-${i}`} className="border-b border-muted/20">
                            {row.map((cell, j) => (
                                <td key={`cell-${j}`} className="px-3 py-2">
                                    {cell}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
            {rows.length > 100 && (
                <div className="text-sm text-muted py-2">{t('markdown.tableTruncated', { count: rows.length })}</div>
            )}
        </div>
    );
}

/**
 * Code block renderer for raw content
 */
function CodeRenderer({ content, path }: { content: unknown; path: string }): ReactElement {
    const ext = path.split('.').pop()?.toLowerCase() || '';
    const code = typeof content === 'string' ? content : JSON.stringify(content, null, 2);

    return (
        <pre className="overflow-x-auto p-3 bg-muted/10 rounded text-sm">
            <code className={`language-${ext}`}>{code}</code>
        </pre>
    );
}

const SVG_SANITIZE_OPTIONS = {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['foreignObject'],
};

/**
 * Sanitize SVG markup using DOMPurify.
 * Allows only safe SVG elements; strips scripts, event handlers, and foreignObject.
 */
export function sanitizeSvg(svg: string): string {
    return DOMPurify.sanitize(svg, SVG_SANITIZE_OPTIONS);
}

/** A sanitized SVG, drawn without the external URLs that wait for the user. */
export interface HeldSvg {
    markup: string;
    /** The URLs taken out of the markup. */
    heldUrls: string[];
}

/** DOMPurify hooks are global to an instance, and this one's must not reach the other users of the default one. */
const externalUrlPurifier = DOMPurify();

/**
 * {@link sanitizeSvg}, which also takes out every URL that would make the browser request another host as soon as
 * the SVG is in the page: `href` of images, filters and references, and CSS in attributes and stylesheets. The
 * `href` of a link stays, because the user follows it.
 */
function sanitizeAndHoldSvg(svg: string): HeldSvg {
    const heldUrls = new Set<string>();
    const report = (held: ReturnType<typeof holdCssUrls>): string => {
        for (const url of held.heldUrls) heldUrls.add(url);
        return held.css;
    };

    externalUrlPurifier.addHook('uponSanitizeAttribute', (element, attribute) => {
        const { attrName, attrValue } = attribute;
        if (attrName === 'href' || attrName === 'xlink:href') {
            if (element.nodeName.toLowerCase() === 'a' || !isHeldUrl(attrValue)) return;
            heldUrls.add(attrValue);
            attribute.keepAttr = false;
            return;
        }
        attribute.attrValue = report(attrName === 'style' ? holdCssUrls(attrValue) : holdCssValueUrls(attrValue));
    });
    externalUrlPurifier.addHook('uponSanitizeElement', (node) => {
        if (node.nodeName.toLowerCase() !== 'style') return;
        node.textContent = report(holdCssUrls(node.textContent ?? ''));
    });
    try {
        return { markup: externalUrlPurifier.sanitize(svg, SVG_SANITIZE_OPTIONS), heldUrls: [...heldUrls] };
    } finally {
        externalUrlPurifier.removeAllHooks();
    }
}

/**
 * Agent-supplied SVG, made responsive, with the sanitizer both first and last.
 *
 * - First, so the responsive rewrite (a regex over markup) sees the sanitizer's normalised serialization:
 *   double-quoted attributes, `>` escaped in attribute values. On raw markup a single-quoted `style` or a
 *   literal `>` inside an attribute would make the rewrite drop the responsive styles or the `viewBox`.
 * - Last, because markup rewritten after sanitizing is markup nobody sanitized: a browser that serializes
 *   `<` and `>` unescaped in attribute values would let the rewrite reopen a closed attribute. The external
 *   URLs are held in this pass, so the policy sees exactly what goes into the page.
 */
export function sanitizeResponsiveSvg(svg: string): HeldSvg {
    return sanitizeAndHoldSvg(makeSvgResponsive(sanitizeSvg(svg)));
}

/**
 * Make SVG responsive — remove fixed dimensions, ensure viewBox. Its output is not safe to insert:
 * use {@link sanitizeResponsiveSvg} for untrusted SVG.
 */
export function makeSvgResponsive(svg: string): string {
    return svg.replace(/<svg([^>]*)>/i, (_full: string, attrs: string) => {
        let a = attrs;
        if (!/viewBox/i.test(a)) {
            const w = /\swidth\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(a);
            const h = /\sheight\s*=\s*["']?(\d+(?:\.\d+)?)/i.exec(a);
            if (w && h) a += ` viewBox="0 0 ${w[1]} ${h[1]}"`;
        }
        a = a
            .replace(/\swidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
            .replace(/\sheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '');
        if (/style="/i.test(a)) {
            a = a.replace(
                /style="([^"]*)"/i,
                (_: string, v: string) => `style="${v};width:100%;height:auto;display:block;max-width:100%;"`,
            );
        } else {
            a += ' style="width:100%;height:auto;display:block;max-width:100%;"';
        }
        if (!/preserveAspectRatio=/i.test(a)) {
            a += ' preserveAspectRatio="xMidYMid meet"';
        }
        return `<svg${a}>`;
    });
}

/**
 * Mockup renderer — renders raw SVG content inline after sanitization. What the SVG would load from another host
 * waits for the button below it.
 */
export function MockupRenderer({ content }: { content: unknown }): ReactElement {
    // Changes when the user accepts the held URLs, to sanitize again with them.
    const [loads, setLoads] = useState(0);
    const svg = useMemo(() => {
        void loads;
        const raw = typeof content === 'string' ? content.trim() : '';
        return raw ? sanitizeResponsiveSvg(raw) : null;
    }, [content, loads]);

    if (!svg?.markup) {
        return <CodeBlockPlaceholder type="expand" error="Empty mockup" />;
    }

    return (
        <>
            <div
                style={{ margin: '16px 0', width: '100%', overflowX: 'auto' }}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG content is processed/sanitized upstream for inline rendering
                dangerouslySetInnerHTML={{ __html: svg.markup }}
            />
            <ExternalContentButton urls={svg.heldUrls} onLoad={() => setLoads((count) => count + 1)} />
        </>
    );
}

/**
 * Image renderer. The content of an image file is the signed URL of our own storage; any other content is text
 * that the agent wrote, so an image of another host waits for the user.
 */
function ImageRenderer({
    content,
    path,
    contentType,
}: Pick<ArtifactContentRendererProps, 'content' | 'path' | 'contentType'>): ReactElement {
    const { t } = useUITranslation();
    const url = typeof content === 'string' ? content : '';
    const alt = path.split('/').pop() || t('markdown.artifactImage');

    const image = <img src={url} alt={alt} className="max-w-full h-auto rounded" loading="lazy" />;
    if (contentType === 'binary') return image;
    return (
        <ExternalImageGate src={url} alt={alt}>
            {image}
        </ExternalImageGate>
    );
}

/**
 * ArtifactContentRenderer - Main component
 *
 * Renders artifact content based on explicit type or auto-detection.
 */
export function ArtifactContentRenderer({
    content,
    renderType,
    path,
    runId,
    contentType,
}: ArtifactContentRendererProps): ReactElement {
    const { MarkdownRenderer } = useCodeBlockContext();
    const { i18n } = useUITranslation();

    // Determine actual render type
    const actualType = useMemo(() => {
        if (renderType !== 'auto') {
            return renderType;
        }
        return autoDetectRenderType(content, path, contentType);
    }, [content, path, contentType, renderType]);

    // Render based on type
    switch (actualType) {
        case 'chart': {
            const spec = toVegaLiteSpec(content);
            if (!spec) {
                return (
                    <CodeBlockPlaceholder
                        type="chart"
                        error="Only Vega-Lite charts are supported. Recharts rendering has been retired."
                    />
                );
            }
            return (
                <CodeBlockErrorBoundary type="chart" fallbackCode={JSON.stringify(content, null, 2)}>
                    <VegaLiteChart spec={spec} artifactRunId={runId} />
                </CodeBlockErrorBoundary>
            );
        }

        case 'vega-lite': {
            const spec = toVegaLiteSpec(content);
            if (!spec) {
                return <CodeBlockPlaceholder type="chart" error="Invalid Vega-Lite specification" />;
            }
            return (
                <CodeBlockErrorBoundary type="chart" fallbackCode={JSON.stringify(content, null, 2)}>
                    <VegaLiteChart spec={spec} artifactRunId={runId} />
                </CodeBlockErrorBoundary>
            );
        }

        case 'fusion-fragment': {
            // For fusion fragments, content should have { template, data }
            // Wrap with FusionFragmentProvider to inject VegaLiteChart for embedded charts
            const fragmentContent = content as { template?: unknown; data?: Record<string, unknown> };
            console.log('[ArtifactContentRenderer] fusion-fragment:', {
                hasTemplate: !!fragmentContent.template,
                hasData: !!fragmentContent.data,
                runId,
                hasVegaLiteChart: !!VegaLiteChart,
            });
            if (fragmentContent.template && fragmentContent.data) {
                return (
                    <CodeBlockErrorBoundary type="fusion-fragment" fallbackCode={JSON.stringify(content, null, 2)}>
                        <FusionFragmentProvider
                            data={fragmentContent.data}
                            ChartComponent={VegaLiteChart}
                            artifactRunId={runId}
                            locale={i18n.language}
                        >
                            <FusionFragmentHandler
                                code={JSON.stringify(fragmentContent.template)}
                                data={fragmentContent.data}
                            />
                        </FusionFragmentProvider>
                    </CodeBlockErrorBoundary>
                );
            }
            // If no data wrapper, treat as template-only (needs context from parent provider)
            return (
                <CodeBlockErrorBoundary type="fusion-fragment" fallbackCode={JSON.stringify(content, null, 2)}>
                    <FusionFragmentHandler code={JSON.stringify(content)} />
                </CodeBlockErrorBoundary>
            );
        }

        case 'table':
            return (
                <CodeBlockErrorBoundary type="table" fallbackCode={JSON.stringify(content, null, 2)}>
                    <TableRenderer content={content} />
                </CodeBlockErrorBoundary>
            );

        case 'markdown': {
            const markdownContent = typeof content === 'string' ? content : String(content);
            return (
                <CodeBlockErrorBoundary type="markdown" fallbackCode={markdownContent}>
                    {MarkdownRenderer ? (
                        <MarkdownRenderer artifactRunId={runId}>{markdownContent}</MarkdownRenderer>
                    ) : (
                        <pre className="overflow-x-auto p-3 bg-muted/10 rounded text-sm">
                            <code>{markdownContent}</code>
                        </pre>
                    )}
                </CodeBlockErrorBoundary>
            );
        }

        case 'mockup':
            return (
                <CodeBlockErrorBoundary type="expand" fallbackCode={typeof content === 'string' ? content : path}>
                    <MockupRenderer content={content} />
                </CodeBlockErrorBoundary>
            );

        case 'image':
            return (
                <CodeBlockErrorBoundary type="image" fallbackCode={path}>
                    <ImageRenderer content={content} path={path} contentType={contentType} />
                </CodeBlockErrorBoundary>
            );
        default:
            return <CodeRenderer content={content} path={path} />;
    }
}
