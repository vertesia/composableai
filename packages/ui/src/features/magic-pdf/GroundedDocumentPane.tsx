import { type ContentObject, type DocumentMetadata, PDF_RENDITION_NAME } from '@vertesia/common';
import { cn, Spinner, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDocumentLanguage } from '../document-viewer/documentLanguage.js';
import { useBrowserFileUrl } from '../document-viewer/useBrowserFileUrl.js';
import { keepPageTargetInView } from '../pdf-viewer/pageTargetScroll.js';
import { SimplePdfViewer } from '../pdf-viewer/SimplePdfViewer.js';
import type { NormalizedFieldEvidence } from './grounded-extraction-model.js';

const ACTIVE_BOX = '[data-grounded-box][data-active="true"]';

/** The field a person looks at, and which of its places in the document. */
export interface FieldSelection {
    pointer: string;
    evidenceIndex: number;
}

/** Where the document must scroll to. Every new object scrolls again, even to the same place. */
export interface EvidenceTarget {
    page: number;
    /** Whether a box is drawn there. Without one, the page itself is the target. */
    hasBox: boolean;
}

interface GroundedDocumentPaneProps {
    object: ContentObject | undefined;
    isLoading: boolean;
    evidenceByPage: Map<number, NormalizedFieldEvidence[]>;
    selection?: FieldSelection;
    target?: EvidenceTarget;
    onSelectEvidence: (evidence: NormalizedFieldEvidence) => void;
}

/** The source document with a box at each place a value was read from: its PDF, its PDF rendition, or its image. */
export function GroundedDocumentPane({ object, isLoading, ...viewer }: GroundedDocumentPaneProps) {
    const { t } = useUITranslation();
    const source = object?.content?.source;
    const type = object?.content?.type ?? '';
    const metadata = object?.metadata as DocumentMetadata | undefined;
    const pdfSource =
        type === 'application/pdf'
            ? source
            : metadata?.renditions?.find((rendition) => rendition.name === PDF_RENDITION_NAME)?.content?.source;

    if (pdfSource) return <PdfPane {...viewer} source={pdfSource} language={getDocumentLanguage(object)} />;
    if (source && type.startsWith('image/')) return <ImagePane {...viewer} source={source} />;
    if (isLoading) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner />
            </div>
        );
    }
    return <PreviewUnavailable>{t('grounded.pageImageUnavailable')}</PreviewUnavailable>;
}

function PreviewUnavailable({ children }: { children: string }) {
    return <div className="flex h-full items-center justify-center p-4 text-sm text-muted">{children}</div>;
}

type ViewerProps = Omit<GroundedDocumentPaneProps, 'object' | 'isLoading'> & { source: string; language?: string };

function PdfPane({ source, language, evidenceByPage, selection, target, onSelectEvidence }: ViewerProps) {
    const container = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!target || !container.current) return;
        return keepPageTargetInView(container.current, {
            page: target.page,
            selector: target.hasBox ? ACTIVE_BOX : undefined,
        });
    }, [target]);

    const renderPageOverlay = useCallback(
        (page: number) => {
            const evidence = evidenceByPage.get(page);
            return evidence ? (
                <EvidenceBoxes evidence={evidence} selection={selection} onSelectEvidence={onSelectEvidence} />
            ) : null;
        },
        [evidenceByPage, onSelectEvidence, selection],
    );

    return (
        <div ref={container} className="relative h-full">
            <SimplePdfViewer
                source={source}
                language={language}
                className="h-full"
                renderPageOverlay={renderPageOverlay}
                goTo={target}
            />
        </div>
    );
}

function ImagePane({ source, evidenceByPage, selection, target, onSelectEvidence }: ViewerProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const browserUrl = useBrowserFileUrl(client.files, source);
    const container = useRef<HTMLDivElement>(null);
    const [url, setUrl] = useState<string>();
    const [isDrawn, setIsDrawn] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setUrl(undefined);
        setIsDrawn(false);
        setFailed(false);
        client.files
            .getDownloadUrl(source, undefined, 'inline')
            .then(browserUrl)
            .then((resolved) => {
                if (!cancelled) setUrl(resolved);
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, [browserUrl, client, source]);

    // The boxes have no size until the image does.
    useEffect(() => {
        if (!target?.hasBox || !isDrawn) return;
        container.current?.querySelector(ACTIVE_BOX)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, [isDrawn, target]);

    if (failed) return <PreviewUnavailable>{t('grounded.pageImageUnavailable')}</PreviewUnavailable>;
    if (!url) {
        return (
            <div className="flex h-full items-center justify-center">
                <Spinner />
            </div>
        );
    }
    return (
        <div ref={container} className="h-full flex-1 overflow-auto p-2">
            <div className="relative w-full">
                <img
                    src={url}
                    alt={t('grounded.pageAlt', { page: 1 })}
                    className="w-full select-none"
                    onLoad={() => setIsDrawn(true)}
                    onError={() => setFailed(true)}
                />
                <div className="pointer-events-none absolute inset-0">
                    <EvidenceBoxes
                        evidence={evidenceByPage.get(1) ?? []}
                        selection={selection}
                        onSelectEvidence={onSelectEvidence}
                    />
                </div>
            </div>
        </div>
    );
}

function boxStyle(evidence: NormalizedFieldEvidence, isSelected: boolean, isActive: boolean): string {
    if (isActive) return 'z-20 border-2 border-info bg-info/30';
    if (isSelected) return 'z-10 border-2 border-dashed border-info bg-info/10';
    if (evidence.verified) return 'border-success/70 hover:bg-success/20';
    if (evidence.reviewed) return 'border-info/70 hover:bg-info/20';
    return 'border-attention/80 hover:bg-attention/20';
}

function EvidenceBoxes({
    evidence,
    selection,
    onSelectEvidence,
}: Pick<GroundedDocumentPaneProps, 'selection' | 'onSelectEvidence'> & { evidence: NormalizedFieldEvidence[] }) {
    return evidence.flatMap((item) =>
        item.boxes.map(([x, y, width, height], box) => {
            const isSelected = selection?.pointer === item.pointer;
            const isActive = isSelected && selection.evidenceIndex === item.index;
            const { cells } = item;
            return (
                <VTooltip
                    key={`${item.pointer}:${item.index}:${box}`}
                    description={
                        <span className="flex flex-col gap-0.5">
                            <span className="font-medium">{item.path}</span>
                            {cells && (
                                <span className="font-mono">
                                    {cells.start === cells.end ? cells.start : `${cells.start}:${cells.end}`}
                                </span>
                            )}
                            {item.excerpt && <span>{item.excerpt}</span>}
                        </span>
                    }
                    size="xs"
                    asChild
                >
                    {/* A raw button: the tooltip spreads its trigger props on it, and it is drawn as a bare box. */}
                    <button
                        type="button"
                        data-grounded-box
                        data-active={isActive || undefined}
                        aria-label={item.path}
                        aria-pressed={isActive}
                        onClick={(e) => {
                            e.stopPropagation();
                            onSelectEvidence(item);
                        }}
                        className={cn(
                            'pointer-events-auto absolute cursor-pointer rounded-[1px] border transition-colors',
                            boxStyle(item, isSelected, isActive),
                            item.misaligned && 'border-dashed',
                        )}
                        style={{
                            left: `${x * 100}%`,
                            top: `${y * 100}%`,
                            width: `${width * 100}%`,
                            height: `${height * 100}%`,
                        }}
                    />
                </VTooltip>
            );
        }),
    );
}
