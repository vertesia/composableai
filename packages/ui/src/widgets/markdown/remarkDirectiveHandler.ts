/**
 * Custom remark plugin that transforms remark-directive nodes into
 * HTML elements for columns layout and callout containers.
 *
 * Supported directives:
 *   :::columns          → <div class="md-columns">
 *   :::column{width=50%}→ <div class="md-column" style="width:50%">
 *   :::note / :::warning / :::tip / :::caution / :::important → callout <div>s
 *   :::name             → <div class="md-name"> (generic fallback)
 */
import { SKIP, type VisitorResult, visit } from 'unist-util-visit';

type RemarkNode = Parameters<typeof visit>[0];
type RemarkTree = RemarkNode & { children: RemarkNode[] };

// Callout types mapped to CSS modifier classes (semantic design system)
const CALLOUT_TYPES: Record<string, string> = {
    note: 'md-callout-info',
    tip: 'md-callout-info',
    warning: 'md-callout-attention',
    important: 'md-callout-attention',
    caution: 'md-callout-destructive',
};

/** The title of a callout, by its type. */
export type CalloutLabels = Record<string, string>;

interface DirectiveNode {
    type: string;
    name: string;
    attributes?: Record<string, string>;
    data?: {
        hName?: string;
        hProperties?: Record<string, unknown>;
    };
    children?: DirectiveNode[];
}

/** A plain CSS length or percentage. Anything else could add declarations, such as an image to load. */
const COLUMN_WIDTH = /^\d+(\.\d+)?(%|[a-z]+)$/i;

export function remarkDirectiveHandler({ labels }: { labels: CalloutLabels }) {
    return (tree: RemarkTree, file: { toString(): string }) => {
        visit(tree, (node, index, parent): VisitorResult => {
            if (node.type === 'textDirective') {
                // Only block directives are supported. The parser also recognizes ordinary
                // colon text such as the minutes in 9:15; preserve its exact source spelling.
                const start = node.position?.start.offset;
                const end = node.position?.end.offset;
                if (parent && index !== undefined && start !== undefined && end !== undefined) {
                    const textNode = {
                        type: 'text',
                        value: file.toString().slice(start, end),
                        position: node.position,
                    };
                    parent.children[index] = textNode;
                }
                return SKIP;
            }
            if (node.type !== 'containerDirective' && node.type !== 'leafDirective') {
                return;
            }

            const d = node as unknown as DirectiveNode;
            if (!d.data) {
                d.data = {};
            }
            const data = d.data;
            const attrs = d.attributes || {};
            const name = d.name;

            // ::pagebreak / :::pagebreak → visual page break indicator
            if (name === 'pagebreak') {
                data.hName = 'hr';
                data.hProperties = { className: 'md-pagebreak' };
                return;
            }

            // :::columns → flex container
            if (name === 'columns') {
                data.hName = 'div';
                data.hProperties = { className: 'md-columns' };
                return;
            }

            // :::column{width=50%} → flex child with optional width
            if (name === 'column') {
                data.hName = 'div';
                const props: Record<string, unknown> = { className: 'md-column' };
                if (attrs.width && COLUMN_WIDTH.test(attrs.width)) {
                    props.style = `flex-basis:${attrs.width};flex-grow:0;flex-shrink:0`;
                }
                data.hProperties = props;
                return;
            }

            // Callout types
            if (name in CALLOUT_TYPES) {
                data.hName = 'div';
                data.hProperties = {
                    className: `md-callout ${CALLOUT_TYPES[name]}`,
                    'data-callout-type': name,
                };
                // Prepend a title paragraph
                const label = labels[name];
                if (label && d.children) {
                    const titleNode = {
                        type: 'paragraph',
                        data: {
                            hName: 'p',
                            hProperties: { className: 'md-callout-title' },
                        },
                        children: [{ type: 'text', value: label }],
                    };
                    d.children.unshift(titleNode as unknown as DirectiveNode);
                }
                return;
            }

            // Generic fallback: :::name → <div class="md-name">. Only the id and class are kept: agents write this
            // text, and an attribute such as style can load an external image without any user action.
            data.hName = 'div';
            data.hProperties = {
                className: `md-${name}`,
                ...(attrs.id && { id: attrs.id }),
            };
            if (attrs.class) {
                data.hProperties.className += ` ${attrs.class}`;
            }
        });
    };
}

/** Translates the titles that `remark-github-blockquote-alert` writes in English ("NOTE"), in capitals as it does. */
export function remarkAlertTitles({ labels, language }: { labels: CalloutLabels; language: string }) {
    return (tree: RemarkTree) => {
        visit(tree, 'paragraph', (node) => {
            const { data, children } = node as unknown as {
                data?: DirectiveNode['data'];
                children: { type: string; value?: string }[];
            };
            if (data?.hProperties?.className !== 'markdown-alert-title') return;
            const title = children.find((child) => child.type === 'text');
            const label = title?.value && labels[title.value.toLowerCase()];
            if (title && label) title.value = label.toLocaleUpperCase(language);
        });
    };
}
