import type { ContentObject } from '@vertesia/common';
import {
    Button,
    ErrorBox,
    errorMessage,
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
    useFetch,
    useFullscreenLayer,
} from '@vertesia/ui/core';
import { i18nInstance, NAMESPACE, useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { X } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode, useRef, useState } from 'react';
import { getDocumentLanguage } from '../document-viewer/documentLanguage.js';
import { PdfPageSlider } from '../pdf-viewer/PdfPageSlider';
import { DownloadPopover } from './DownloadPopover';
import { ExtractedContentView } from './ExtractedContentView';
import { MagicPdfProvider, useMagicPdfContext } from './MagicPdfProvider';

// Error boundary for PDF view
interface ErrorBoundaryProps {
    children: ReactNode;
    onClose?: () => void;
}
interface ErrorBoundaryState {
    hasError: boolean;
    error: Error | null;
}
class PdfViewErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { hasError: true, error };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('PDF View error:', error, errorInfo);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="absolute inset-0 flex items-center justify-center">
                    <div className="flex flex-col items-center gap-4 p-8 max-w-md">
                        <ErrorBox title={i18nInstance.t('pdf.failedToLoadViewer', { ns: NAMESPACE })}>
                            {this.state.error?.message || i18nInstance.t('pdf.unexpectedError', { ns: NAMESPACE })}
                        </ErrorBox>
                        {this.props.onClose && (
                            <Button variant="outline" onClick={this.props.onClose}>
                                {i18nInstance.t('pdf.close', { ns: NAMESPACE })}
                            </Button>
                        )}
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

interface MagicPdfViewProps {
    objectId: string;
    onClose?: () => void;
}
export function MagicPdfView(props: MagicPdfViewProps) {
    const { t } = useUITranslation();
    const layerRef = useRef<HTMLDivElement>(null);
    // Without `onClose` it is the page of a route, not a dialog over one.
    const layerProps = useFullscreenLayer(layerRef, {
        label: t('pdf.viewer'),
        isOpen: Boolean(props.onClose),
        onClose: props.onClose,
    });
    return (
        <div ref={layerRef} {...layerProps} className="fixed inset-0 bg-background z-50 outline-none">
            <MagicPdfContent {...props} />
        </div>
    );
}

function MagicPdfContent({ objectId, onClose }: MagicPdfViewProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();

    const { data: object, error } = useFetch(() => client.store.objects.retrieve(objectId, '+text'), [objectId]);

    if (error) {
        return (
            <div className="flex h-full items-center justify-center">
                <div className="flex flex-col items-center gap-4 p-8 max-w-md">
                    <ErrorBox title={t('pdf.fetchingDocumentFailed')}>{errorMessage(error)}</ErrorBox>
                    {onClose && (
                        <Button variant="outline" onClick={onClose}>
                            {t('pdf.close')}
                        </Button>
                    )}
                </div>
            </div>
        );
    }

    if (!object) {
        return (
            <div className="flex h-full flex-col">
                {/* Header matching the main view layout */}
                <div className="flex h-9 items-center justify-end shrink-0 bg-sidebar px-2 border-b border-sidebar-border">
                    {onClose && (
                        <Button variant="ghost" size="xs" onClick={onClose} title={t('pdf.close')}>
                            <X className="size-4" />
                        </Button>
                    )}
                </div>
                <div className="flex-1 flex items-center justify-center">
                    {/* A still clipping box: the turning corners never overflow a scrolling parent. */}
                    <span className="inline-flex size-8 overflow-hidden rounded-full">
                        <span className="animate-spin rounded-full size-8 border-b-2 border-primary" />
                    </span>
                </div>
            </div>
        );
    }

    return (
        <PdfViewErrorBoundary onClose={onClose}>
            <MagicPdfProvider object={object}>
                <MagicPdfViewImpl object={object} onClose={onClose} />
            </MagicPdfProvider>
        </PdfViewErrorBoundary>
    );
}

interface _MagicPdfViewProps {
    object: ContentObject;
    onClose?: () => void;
}
function MagicPdfViewImpl({ object, onClose }: _MagicPdfViewProps) {
    const { t } = useUITranslation();
    const { count: totalPages, pdfUrl, pdfUrlLoading } = useMagicPdfContext();
    const [pageNumber, setPageNumber] = useState(1);

    return (
        <ResizablePanelGroup direction="horizontal" className="absolute inset-0">
            <ResizablePanel defaultSize={50} minSize={20} maxSize={80} className="bg-muted">
                <PdfPageSlider
                    pdfUrl={pdfUrl}
                    pdfUrlLoading={pdfUrlLoading}
                    pageCount={totalPages}
                    className="h-full"
                    currentPage={pageNumber}
                    onChange={setPageNumber}
                    language={getDocumentLanguage(object)}
                />
            </ResizablePanel>
            <ResizableHandle className="w-[4px] bg-border cursor-ew-resize" />
            <ResizablePanel defaultSize={50} minSize={20} className="flex flex-col">
                {/* Header */}
                <div className="flex h-9 items-center justify-between shrink-0 bg-sidebar px-2 border-b border-sidebar-border">
                    <div className="flex items-center gap-x-2">
                        <DownloadPopover object={object} />
                    </div>
                    <span className="text-xs text-muted">{t('pdf.pageOf', { pageNumber, totalPages })}</span>
                    <div className="flex items-center gap-x-2">
                        {!!onClose && (
                            <Button variant="ghost" size="xs" onClick={onClose} title={t('pdf.close')}>
                                <X className="size-4" />
                            </Button>
                        )}
                    </div>
                </div>
                {/* Content */}
                <div className="flex-1 overflow-auto px-2">
                    <ExtractedContentView
                        pageNumber={pageNumber}
                        viewType="markdown"
                        language={getDocumentLanguage(object)}
                    />
                </div>
            </ResizablePanel>
        </ResizablePanelGroup>
    );
}
