import { cn } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { Element } from 'hast';
import React from 'react';
import Markdown, { type Components, defaultUrlTransform } from 'react-markdown';
import { defListHastHandlers, remarkDefinitionList } from 'remark-definition-list';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkAlert from 'remark-github-blockquote-alert';
import remarkMath from 'remark-math';
import remarkSupersub from 'remark-supersub';
import { SKIP, visit } from 'unist-util-visit';
import { CodeBlockHandlerProvider } from './CodeBlockContext';
import { useCodeBlockRendererRegistry } from './CodeBlockRendering';
import { createDefaultCodeBlockHandlers, ExpandCodeBlockHandler, isExpandLanguage } from './codeBlockHandlers';
import { MarkdownFigure } from './MarkdownFigure';
import { MarkdownImage, type MarkdownImageProps } from './MarkdownImage';
import { MarkdownLink, type MarkdownLinkProps } from './MarkdownLink';
import { MarkdownOverflowBoundary } from './MarkdownOverflowBoundary';
import { normalizeCustomSchemeLinks } from './normalizeCustomSchemeLinks';
import { normalizeDirectives } from './normalizeDirectives';
import { maskMathDelimiters, preprocessMathDelimiters } from './preprocessMathDelimiters';
import { rehypeLinkedExternalImages } from './rehypeLinkedExternalImages';
import { rehypeOrderedListMarkerWidth } from './rehypeOrderedListMarkerWidth';
import { rehypeTableCellWrapping } from './rehypeTableCellWrapping';
import { remarkAlertTitles, remarkDirectiveHandler } from './remarkDirectiveHandler';
import { remarkOptonHtml } from './remarkOptonHtml';
import { remarkRestoreMaskedDollars } from './remarkRestoreMaskedDollars';

type MarkdownTree = Parameters<typeof visit>[0];
type MarkdownNode = { value?: unknown };
type MarkdownParent = { children?: unknown[] };
type RemarkPluginList = NonNullable<React.ComponentProps<typeof Markdown>['remarkPlugins']>;
type RehypePluginList = NonNullable<React.ComponentProps<typeof Markdown>['rehypePlugins']>;
type RehypePlugin = RehypePluginList[number];

// A `$` that the math preprocessor left unescaped — the only way remark-math can produce a math
// node. Currency is escaped to `\$` by `preprocessMathDelimiters` (or masked by
// `maskMathDelimiters`), so it does not match.
const MATH_DELIMITER_REGEX = /(?:^|[^\\])\$/;
const EMPTY_REMARK_PLUGINS: RemarkPluginList = [];
const REMARK_REHYPE_OPTIONS = {
    handlers: {
        ...defListHastHandlers,
    },
};
const BASE_REHYPE_PLUGINS: RehypePluginList = [
    rehypeLinkedExternalImages,
    rehypeOrderedListMarkerWidth,
    rehypeTableCellWrapping,
];

let rehypeKatex: RehypePlugin | undefined;
let rehypeKatexPromise: Promise<RehypePlugin> | undefined;

function loadRehypeKatex(): Promise<RehypePlugin> {
    if (!rehypeKatexPromise) {
        rehypeKatexPromise = import('rehype-katex').then(({ default: plugin }) => {
            rehypeKatex = plugin;
            return plugin;
        });
    }
    return rehypeKatexPromise;
}

/**
 * KaTeX is ~250 KB and most markdown has no math in it, so it is fetched the first time a document
 * containing math delimiters is rendered. Until it resolves, math renders unstyled; once loaded it
 * stays loaded for the rest of the session and later renderers pick it up without a second pass.
 */
function useRehypePlugins(markdown: string): RehypePluginList {
    const hasMath = React.useMemo(() => MATH_DELIMITER_REGEX.test(markdown), [markdown]);
    const [plugin, setPlugin] = React.useState(() => rehypeKatex);

    React.useEffect(() => {
        if (!hasMath || plugin) return;
        let cancelled = false;
        loadRehypeKatex()
            .then((loaded) => {
                if (!cancelled) {
                    setPlugin(() => loaded);
                }
            })
            .catch((err: unknown) => {
                console.error('Failed to load KaTeX; math will render unstyled', err);
            });
        return () => {
            cancelled = true;
        };
    }, [hasMath, plugin]);

    return React.useMemo(() => (plugin ? [...BASE_REHYPE_PLUGINS, plugin] : BASE_REHYPE_PLUGINS), [plugin]);
}

/**
 * Scrolls a table sideways when its columns cannot fit their longest words, instead of letting it
 * overflow the content around it. Callers can replace it through `components.table`.
 */
function MarkdownTable({
    node: _node,
    ...props
}: React.TableHTMLAttributes<HTMLTableElement> & {
    node?: Element;
}) {
    return (
        <div className="overflow-x-auto">
            <table {...props} />
        </div>
    );
}

// Custom URL schemes that we handle in our components
const ALLOWED_CUSTOM_SCHEMES = [
    'artifact:',
    'image:',
    'store:',
    'document:',
    'document://',
    'collection:',
    'interaction:',
    'prompt:',
    'agent:',
    'workflow:',
    'process:',
    'run:',
];

/**
 * Custom URL transform that allows our custom schemes while using
 * the default transform for standard URLs (which sanitizes unsafe schemes).
 */
function customUrlTransform(url: string): string {
    if (ALLOWED_CUSTOM_SCHEMES.some((scheme) => url.startsWith(scheme))) {
        return url;
    }
    return defaultUrlTransform(url);
}

/**
 * Remark plugin to remove HTML comments from markdown
 */
function remarkRemoveComments() {
    return (tree: MarkdownTree) => {
        visit(tree, 'html', (node, index: number | undefined, parent) => {
            const literal = node as MarkdownNode;
            const parentNode = parent as MarkdownParent | undefined;
            if (typeof literal.value === 'string' && /<!--[\s\S]*?-->/.test(literal.value)) {
                if (parentNode?.children && typeof index === 'number') {
                    parentNode.children.splice(index, 1);
                    return [SKIP, index];
                }
            }
        });
    };
}

export interface MarkdownRendererProps {
    children: string;
    components?: Components;
    remarkPlugins?: RemarkPluginList;
    removeComments?: boolean;
    /**
     * Optional workflow run id used to resolve shorthand artifact paths (e.g. artifact:out/result.csv)
     */
    artifactRunId?: string;
    /** Open Markdown artifact links in a host-provided viewer instead of downloading them. */
    onArtifactOpen?: (path: string) => void;
    /** Additional className for the markdown wrapper */
    className?: string;
    /** Additional className for code blocks */
    codeClassName?: string;
    /** Additional className for inline code */
    inlineCodeClassName?: string;
    /** Additional className for links */
    linkClassName?: string;
    /** Additional className for images */
    imageClassName?: string;
    /** Callback when user selects a proposal option */
    onProposalSelect?: (optionId: string) => void;
    /** Callback when user submits free-form response to proposal */
    onProposalSubmit?: (response: string) => void;
    /**
     * Keep parser source positions aligned with `children` by skipping source-changing
     * normalization; math delimiters are still disambiguated, in a length-preserving way.
     * Editing surfaces use this when node offsets are part of an anchor.
     */
    preserveSourcePositions?: boolean;
}

// Create default handlers once, outside component
const defaultCodeBlockHandlers = createDefaultCodeBlockHandlers();

function MarkdownRendererComponent({
    children,
    components,
    remarkPlugins = EMPTY_REMARK_PLUGINS,
    removeComments = true,
    artifactRunId,
    onArtifactOpen,
    className,
    codeClassName,
    inlineCodeClassName,
    linkClassName,
    imageClassName,
    onProposalSelect,
    onProposalSubmit,
    preserveSourcePositions = false,
}: MarkdownRendererProps) {
    const { t, i18n } = useUITranslation();
    const codeBlockRegistry = useCodeBlockRendererRegistry();
    const { markdown: normalizedMarkdown, mask } = React.useMemo(
        () =>
            preserveSourcePositions
                ? maskMathDelimiters(children)
                : { markdown: normalizeDirectives(normalizeCustomSchemeLinks(preprocessMathDelimiters(children))) },
        [children, preserveSourcePositions],
    );

    // Remark plugins (markdown parsing)
    // Order matters: GFM first, then directive (must precede handler),
    // then definition-list/supersub, then math, then masked-dollar restore (so user plugins never
    // see the mask), then user plugins.
    const remarkPluginsArray = React.useMemo(() => {
        const restoreMaskedDollars: RemarkPluginList = mask ? [[remarkRestoreMaskedDollars, { mask }]] : [];
        const labels = {
            note: t('markdown.callout.note'),
            tip: t('markdown.callout.tip'),
            warning: t('markdown.callout.warning'),
            important: t('markdown.callout.important'),
            caution: t('markdown.callout.caution'),
        };
        const result: RemarkPluginList = [
            remarkGfm,
            remarkDirective,
            [remarkDirectiveHandler, { labels }],
            remarkAlert,
            [remarkAlertTitles, { labels, language: i18n.language }],
            remarkDefinitionList,
            remarkSupersub,
            remarkMath,
            ...restoreMaskedDollars,
            remarkOptonHtml,
            ...remarkPlugins,
        ];
        if (removeComments) {
            result.push(remarkRemoveComments);
        }
        return result;
    }, [remarkPlugins, removeComments, mask, t, i18n.language]);

    // Rehype plugins (HTML processing, including KaTeX for math)
    const rehypePluginsArray = useRehypePlugins(normalizedMarkdown);

    const componentsWithOverrides = React.useMemo(() => {
        const baseComponents = components || {};
        const ExistingCode = baseComponents.code;
        const ExistingLink = baseComponents.a;
        const ExistingImg = baseComponents.img;

        const CodeComponent = ({
            node,
            className: codeClassName_,
            children: codeChildren,
            ...props
        }: {
            node?: Element;
            className?: string;
            children?: React.ReactNode;
        }) => {
            const match = /language-([\w-]+)/.exec(codeClassName_ || '');
            const isInline = !match;
            const language = match ? match[1] : '';

            // Check registry for custom renderer (includes default handlers)
            if (!isInline && language) {
                // First check user-provided registry
                if (codeBlockRegistry) {
                    const CustomComponent = codeBlockRegistry.getComponent(language);
                    if (CustomComponent) {
                        const code = String(codeChildren || '').trim();
                        return <CustomComponent code={code} language={language} />;
                    }
                }

                // Check for expand:* pattern (e.g., expand:chart, expand:table)
                if (isExpandLanguage(language)) {
                    const code = String(codeChildren || '').trim();
                    return <ExpandCodeBlockHandler code={code} language={language} />;
                }

                // Then check default handlers (chart, vega-lite, mermaid, proposal, askuser)
                const DefaultHandler = defaultCodeBlockHandlers[language];
                if (DefaultHandler) {
                    const code = String(codeChildren || '').trim();
                    return <DefaultHandler code={code} language={language} />;
                }
            }

            // Delegate to existing code component if provided
            if (typeof ExistingCode === 'function') {
                return (
                    <ExistingCode node={node} className={codeClassName_} {...props}>
                        {codeChildren}
                    </ExistingCode>
                );
            }

            // Default code rendering
            const baseInlineClass = 'px-1.5 py-0.5 rounded';
            const baseCodeClass = '';

            return (
                <code
                    {...props}
                    className={
                        isInline
                            ? `${baseInlineClass} ${inlineCodeClassName || ''}`
                            : `${baseCodeClass} ${codeClassName || ''}`
                    }
                >
                    {codeChildren}
                </code>
            );
        };

        const LinkComponent = (props: { node?: Element; href?: string; children?: React.ReactNode }) => {
            const { node, href, children: linkChildren, ...rest } = props;
            return (
                <MarkdownLink
                    node={node}
                    href={href}
                    // Underlined also in an app without the typography plugin: color alone does not tell a link from text.
                    className={cn('underline', linkClassName)}
                    artifactRunId={artifactRunId}
                    onArtifactOpen={onArtifactOpen}
                    ExistingLink={
                        typeof ExistingLink === 'function'
                            ? (ExistingLink as React.ComponentType<MarkdownLinkProps>)
                            : undefined
                    }
                    {...rest}
                >
                    {linkChildren}
                </MarkdownLink>
            );
        };

        const ImageComponent = (props: { node?: unknown; src?: string; alt?: string; title?: string }) => {
            const { node, src, alt, title, ...rest } = props;

            // If image has a title, render as figure with caption
            if (title) {
                return (
                    <MarkdownFigure
                        src={src}
                        alt={alt}
                        caption={title}
                        className={imageClassName}
                        artifactRunId={artifactRunId}
                    />
                );
            }

            return (
                <MarkdownImage
                    node={node}
                    src={src}
                    alt={alt}
                    className={imageClassName}
                    artifactRunId={artifactRunId}
                    ExistingImg={
                        typeof ExistingImg === 'function'
                            ? (ExistingImg as React.ComponentType<MarkdownImageProps>)
                            : undefined
                    }
                    {...rest}
                />
            );
        };

        return {
            table: MarkdownTable,
            ...baseComponents,
            code: CodeComponent,
            a: LinkComponent,
            img: ImageComponent,
        };
    }, [
        components,
        artifactRunId,
        onArtifactOpen,
        codeBlockRegistry,
        codeClassName,
        inlineCodeClassName,
        linkClassName,
        imageClassName,
    ]);

    const markdownContent = (
        <CodeBlockHandlerProvider
            artifactRunId={artifactRunId}
            onProposalSelect={onProposalSelect}
            onProposalSubmit={onProposalSubmit}
            MarkdownRenderer={MarkdownRenderer}
        >
            <MarkdownOverflowBoundary source={children}>
                <Markdown
                    remarkPlugins={remarkPluginsArray}
                    rehypePlugins={rehypePluginsArray}
                    remarkRehypeOptions={REMARK_REHYPE_OPTIONS}
                    components={componentsWithOverrides}
                    urlTransform={customUrlTransform}
                >
                    {normalizedMarkdown}
                </Markdown>
            </MarkdownOverflowBoundary>
        </CodeBlockHandlerProvider>
    );

    if (className) {
        return <div className={`md-content ${className}`}>{markdownContent}</div>;
    }

    return <div className="md-content">{markdownContent}</div>;
}

export const MarkdownRenderer = React.memo(MarkdownRendererComponent);
