import { Component, type ReactNode } from 'react';

interface MarkdownOverflowBoundaryProps {
    /** The markdown source, shown as is when it cannot be rendered. */
    source: string;
    children: ReactNode;
}

interface MarkdownOverflowBoundaryState {
    error?: unknown;
    /** The source being rendered when the error was caught. */
    failedSource?: string;
}

function isStackOverflow(error: unknown): boolean {
    // Chrome and Safari throw a RangeError ("Maximum call stack size exceeded"); Firefox throws an InternalError ("too much recursion").
    if (!(error instanceof Error)) return false;
    return (error instanceof RangeError && /call stack/i.test(error.message)) || error.name === 'InternalError';
}

/**
 * Shows markdown as its source text when it is nested too deeply to render. The parser and the tree
 * conversions are recursive, so a few thousand `>` or list markers overflow the stack, and the error would
 * otherwise take down whatever contains the message. Any other error goes on to the boundary of the host.
 */
export class MarkdownOverflowBoundary extends Component<MarkdownOverflowBoundaryProps, MarkdownOverflowBoundaryState> {
    state: MarkdownOverflowBoundaryState = {};

    static getDerivedStateFromError(error: unknown): MarkdownOverflowBoundaryState {
        return { error };
    }

    static getDerivedStateFromProps(
        { source }: MarkdownOverflowBoundaryProps,
        { error, failedSource }: MarkdownOverflowBoundaryState,
    ): MarkdownOverflowBoundaryState | null {
        if (error === undefined) return null;
        if (failedSource === undefined) return { failedSource: source };
        // Text appended while a message streams does not make it shallower, so parsing it again would only
        // fail again, at a growing cost. The last character is left out of the comparison: a streaming message ends
        // with a cursor that the next text replaces. Any other text gets a new try.
        return source.startsWith(failedSource.slice(0, -1)) ? null : { error: undefined, failedSource: undefined };
    }

    render() {
        const { error } = this.state;
        if (error === undefined) return this.props.children;
        if (!isStackOverflow(error)) throw error;
        return <div className="whitespace-pre-wrap wrap-anywhere">{this.props.source}</div>;
    }
}
