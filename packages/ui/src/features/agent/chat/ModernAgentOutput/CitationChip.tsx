import type { AnswerCitation, ContentObject } from '@vertesia/common';
import { Button, Modal, ModalBody, ModalTitle } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { type ComponentProps, type ComponentType, createContext, useContext, useEffect, useState } from 'react';
import { getDocumentLanguage } from '../../../document-viewer/documentLanguage.js';
import { useBrowserFileUrl } from '../../../document-viewer/useBrowserFileUrl.js';
import { PdfPageRenderer } from '../../../pdf-viewer/PdfPageRenderer.js';
import { citationOfHref } from './citationMarkers';

/** Width the cited page is drawn at in the viewer, in CSS pixels (chosen: fits the large modal). */
const PAGE_WIDTH = 760;

/**
 * Where a citation chip opens its document. A conversation with a document panel provides it, so a chip shows the
 * cited document in the panel with every citation of the answer on it; without one, a chip opens a modal.
 */
export interface CitationPanel {
    /** Show `citation` in the panel, with the other located citations of the same answer (`answer`). */
    openCitation: (citation: AnswerCitation, answer: AnswerCitation[]) => void;
}

export const CitationPanelContext = createContext<CitationPanel | null>(null);

interface CitationChipProps {
    citation: AnswerCitation;
    /** Every citation of the answer the chip is in. */
    answer?: AnswerCitation[];
    /** The number the answer shows for this citation. */
    label: string;
}

/** A numbered citation of an agent answer: opens the cited page with the cited lines highlighted. */
export function CitationChip({ citation, answer, label }: CitationChipProps) {
    const { t } = useUITranslation();
    const panel = useContext(CitationPanelContext);
    const [open, setOpen] = useState(false);
    const page = citation.page;
    const title = page ? t('agent.citation.open', { page }) : t('agent.citation.openDocument');
    return (
        <>
            <Button
                variant="unstyled"
                className={`mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 align-super text-[11px] font-medium leading-none ${
                    citation.support === 'weak' ? 'bg-attention text-attention' : 'bg-info text-info'
                }`}
                onClick={() => (panel ? panel.openCitation(citation, answer ?? [citation]) : setOpen(true))}
                aria-label={title}
                title={citation.support === 'weak' ? `${title} — ${t('agent.citation.weak')}` : title}
            >
                {label}
            </Button>
            {open && (
                <Modal isOpen onClose={() => setOpen(false)} size="xl" description={title}>
                    <ModalTitle>{title}</ModalTitle>
                    <ModalBody>
                        <CitationPageView citation={citation} />
                    </ModalBody>
                </Modal>
            )}
        </>
    );
}

/**
 * A markdown anchor that renders the citation links of an answer (`[1](#cite-0)`) as citation chips, and every
 * other link with the given anchor.
 */
export function withCitationChips<P extends ComponentProps<'a'>>(
    Anchor: ComponentType<P>,
    citations: AnswerCitation[] | undefined,
): ComponentType<P> {
    if (!citations?.length) return Anchor;
    return function CitationAnchor(props: P) {
        const citation = citationOfHref(props.href, citations);
        if (citation) {
            return <CitationChip citation={citation} answer={citations} label={String(props.children ?? '')} />;
        }
        return <Anchor {...props} />;
    };
}

/**
 * The PDF a citation's regions are drawn on, and the language of the document. The URL is undefined while loading, null
 * when there is none (the document cannot be read, has changed since the citation was resolved, or has no PDF).
 */
export function useCitationPdf(citation: AnswerCitation): { url: string | null | undefined; language?: string } {
    const { client } = useUserSession();
    // Each state is keyed by what it was read for, so a citation of another document, or of another revision of the
    // same one, never shows the previous one's PDF while its own loads.
    const key = `${citation.object_id}@${citation.content_etag ?? ''}`;
    const [loaded, setLoaded] = useState<{ key: string; object: ContentObject | null }>();
    const object = loaded?.key === key ? loaded.object : undefined;
    const source = object ? pdfSourceOf(object, citation) : undefined;
    const browserUrl = useBrowserFileUrl(client.files, source);
    // Keyed by the revision too: a new revision at the same source URI must not show the previous one's URL, which
    // useBrowserFileUrl may already have revoked.
    const [resolved, setResolved] = useState<{ key: string; source: string | undefined; url: string | null }>();
    const pdfUrl =
        object !== undefined && resolved && resolved.key === key && resolved.source === source
            ? resolved.url
            : undefined;

    useEffect(() => {
        let active = true;
        client.objects
            .retrieve(key.slice(0, key.indexOf('@')))
            .then((o) => active && setLoaded({ key, object: o }))
            .catch(() => active && setLoaded({ key, object: null }));
        return () => {
            active = false;
        };
    }, [client, key]);

    useEffect(() => {
        if (object === undefined) return;
        if (!source) {
            setResolved({ key, source, url: null });
            return;
        }
        let active = true;
        client.files
            .getDownloadUrl(source, undefined, 'inline')
            .then(browserUrl)
            .then((url) => active && setResolved({ key, source, url }))
            .catch(() => active && setResolved({ key, source, url: null }));
        return () => {
            active = false;
        };
    }, [client, key, object, source, browserUrl]);

    return { url: object === null ? null : pdfUrl, language: getDocumentLanguage(object ?? undefined) };
}

/** The regions of citations over a page drawn `width` pixels wide; `focused` ones stand out. */
export function CitationRegions({
    citations,
    width,
    focused,
}: {
    citations: AnswerCitation[];
    width: number;
    focused?: AnswerCitation;
}) {
    return citations.flatMap((citation, i) => {
        const scale = citation.page_width ? width / citation.page_width : 1;
        const isFocused = !focused || citation === focused;
        return citation.regions.map(([x0, y0, x1, y1]) => (
            <div
                key={`${i}-${x0}-${y0}-${x1}-${y1}`}
                data-testid="citation-region"
                data-citation-region
                data-focused={isFocused || undefined}
                className={`pointer-events-none absolute rounded-sm ${
                    isFocused ? 'bg-attention/40 ring-2 ring-attention' : 'bg-attention/15 ring-1 ring-attention/50'
                }`}
                style={{
                    left: x0 * scale,
                    top: y0 * scale,
                    width: (x1 - x0) * scale,
                    height: (y1 - y0) * scale,
                }}
            />
        ));
    });
}

/**
 * The PDF of a cited document as the viewer shows it (the `PDF` rendition of a Word or PowerPoint file, pinned to the
 * content the citation was resolved on, else the content itself), at the cited page, with its regions drawn over it.
 */
export function CitationPageView({ citation }: { citation: AnswerCitation }) {
    const { t } = useUITranslation();
    const { url: pdfUrl, language } = useCitationPdf(citation);

    if (pdfUrl === null || !citation.page) {
        return <div className="p-4 text-sm text-muted">{t('agent.citation.unavailable')}</div>;
    }
    if (!pdfUrl) {
        return <div className="p-4 text-sm text-muted">{t('agent.citation.loading')}</div>;
    }
    return (
        <div className="flex flex-col gap-3">
            <div className="relative mx-auto" style={{ width: PAGE_WIDTH }}>
                <div lang={language}>
                    <PdfPageRenderer pdfUrl={pdfUrl} pageNumber={citation.page} width={PAGE_WIDTH} />
                </div>
                <CitationRegions citations={[citation]} width={PAGE_WIDTH} />
            </div>
        </div>
    );
}

/** Name of the rendition a Word or PowerPoint file is converted to. */
const PDF_RENDITION = 'PDF';

interface Rendition {
    name?: string;
    content?: { source?: string; etag?: string };
}

/**
 * The file the citation's regions are drawn on: the PDF of the content revision the citation was resolved on, or
 * nothing when the document has changed since, since its regions would land on other text.
 */
export function pdfSourceOf(object: Pick<ContentObject, 'content' | 'metadata'>, citation: AnswerCitation) {
    const etag = object.content?.etag;
    if (citation.content_etag && etag && citation.content_etag !== etag) return undefined;
    if (!citation.rendition && object.content?.type === 'application/pdf') return object.content.source;
    // A page citation of a Word or PowerPoint file resolved without a layout names no rendition: its page is one of the
    // PDF rendition, which every viewer shows for such a file.
    const rendition = citation.rendition ?? (object.content?.type ? PDF_RENDITION : undefined);
    if (!rendition) return undefined;
    const wanted = citation.content_etag ?? etag;
    const named = ((object.metadata as { renditions?: Rendition[] } | undefined)?.renditions ?? []).filter(
        (r) => r.name === rendition && r.content?.source,
    );
    // A rendition made from the cited content. Regions were read from such a rendition only (layouts are built from
    // no other), so a rendition that records no content ETag (older converters write none, and may have converted the
    // same content again since, to other bytes) only serves a citation of a page, which draws no region.
    const pinned = named.find((r) => wanted && r.content?.etag === wanted);
    if (pinned) return pinned.content?.source;
    return citation.regions.length ? undefined : named.find((r) => !r.content?.etag)?.content?.source;
}
