import { useUITranslation } from '@vertesia/ui/i18n';
import { JSONCode, MarkdownRenderer } from '@vertesia/ui/widgets';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useMagicPdfContext } from './MagicPdfProvider';
import type { ViewType } from './types';

function LoadingSpinner({ className }: { className?: string }) {
    return (
        <div className={`flex items-center justify-center ${className || ''}`}>
            <Loader2 className="w-6 h-6 animate-spin text-muted" />
        </div>
    );
}

interface ExtractedContentViewProps {
    pageNumber: number;
    viewType: ViewType;
    /** The language of the document. */
    language?: string;
}
export function ExtractedContentView({ viewType, pageNumber, language }: ExtractedContentViewProps) {
    switch (viewType) {
        case 'json':
            return <JsonPageLayoutView pageNumber={pageNumber} />;
        case 'markdown':
            return <MarkdownPageView pageNumber={pageNumber} language={language} />;
        default:
            return <MarkdownPageView pageNumber={pageNumber} language={language} />;
    }
}

interface JsonPageLayoutViewProps {
    pageNumber: number;
}
function JsonPageLayoutView({ pageNumber }: JsonPageLayoutViewProps) {
    const { t } = useUITranslation();
    const [content, setContent] = useState<unknown>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const { layoutProvider } = useMagicPdfContext();

    useEffect(() => {
        setLoading(true);
        setError(null);
        layoutProvider
            .getPageLayout(pageNumber)
            .then((layoutContent) => {
                setContent(layoutContent ? JSON.parse(layoutContent) : null);
                setLoading(false);
            })
            .catch((err: Error) => {
                console.error(err);
                setError(err);
                setLoading(false);
            });
    }, [pageNumber, layoutProvider]);

    if (loading) {
        return (
            <div className="px-4 py-8">
                <LoadingSpinner />
            </div>
        );
    }

    if (error) {
        return <div className="px-4 py-2 text-destructive text-sm">{error.message || t('pdf.failedToLoadLayout')}</div>;
    }

    return content ? <JSONCode className="w-full" data={content} /> : null;
}

interface MarkdownPageViewProps {
    pageNumber: number;
    language?: string;
}
function MarkdownPageView({ pageNumber, language }: MarkdownPageViewProps) {
    const { t } = useUITranslation();
    const [content, setContent] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | null>(null);
    const { markdownProvider } = useMagicPdfContext();

    useEffect(() => {
        setLoading(true);
        setError(null);
        markdownProvider
            .getPageMarkdown(pageNumber)
            .then((md) => {
                setContent(md);
                setLoading(false);
            })
            .catch((err: Error) => {
                console.error(err);
                setError(err);
                setLoading(false);
            });
    }, [pageNumber, markdownProvider]);

    if (loading) {
        return (
            <div className="h-full flex flex-col items-center justify-center gap-2">
                <LoadingSpinner />
                <span className="text-sm text-muted">{t('pdf.loadingPage')}</span>
            </div>
        );
    }

    if (error) {
        return (
            <div className="px-4 py-2 text-destructive text-sm">{error.message || t('pdf.failedToLoadMarkdown')}</div>
        );
    }

    return (
        <div className="px-4 py-2 vprose prose prose-sm max-w-none">
            {content ? (
                <div lang={language}>
                    <MarkdownRenderer>{content}</MarkdownRenderer>
                </div>
            ) : (
                <div>{t('pdf.noMarkdown')}</div>
            )}
        </div>
    );
}
