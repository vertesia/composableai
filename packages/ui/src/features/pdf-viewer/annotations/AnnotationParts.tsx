import { cn } from '@vertesia/ui/core';
import { useLocaleFormat, useUITranslation } from '@vertesia/ui/i18n';
import type { ReactNode } from 'react';
import { UserInfo } from '../../user/index.js';
import { toolOf } from './geometry.js';
import { textParts } from './mentions.js';
import type { PdfAnnotation, PdfAnnotationMention } from './types.js';

/** Next to a name, in digits: the month in letters does not fit in every language. */
export const SHORT_DATE: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'short' };

/** Actions that show when their item is pointed at, has the focus or is selected. Always where there is a touch screen. */
export const actionsClass = (isShown: boolean) =>
    cn(
        'flex shrink-0 items-center',
        !isShown && 'opacity-0 any-pointer-coarse:opacity-100',
        'group-hover/item:opacity-100 group-focus-within/item:opacity-100',
    );

/** A text as it was written, with the names that it mentions. */
export function CommentText({ text, mentions }: { text: string; mentions?: PdfAnnotationMention[] }) {
    return (
        <p dir="auto" className="whitespace-pre-wrap wrap-break-word">
            {textParts(text, mentions).map((part, index) =>
                part.isMention ? (
                    <span key={index} className="font-medium text-info">
                        {part.text}
                    </span>
                ) : (
                    part.text
                ),
            )}
        </p>
    );
}

/** What an annotation is, in the language of the user. */
export function useAnnotationName() {
    const { t } = useUITranslation();
    return ({ shape, page }: Pick<PdfAnnotation, 'shape' | 'page'>) => {
        const names = {
            highlight: t('pdf.highlight'),
            underline: t('pdf.underline'),
            strikeout: t('pdf.strikeout'),
            square: t('pdf.rectangle'),
            circle: t('pdf.oval'),
            line: t('pdf.line'),
            arrow: t('pdf.arrow'),
            polyline: t('pdf.connectedLines'),
            polygon: t('pdf.polygon'),
            ink: t('pdf.freehand'),
            text: t('pdf.note'),
            freetext: t('pdf.textBox'),
            stamp: t('pdf.stamp'),
            'redact-text': t('pdf.textToRedact'),
            'redact-area': t('pdf.areaToRedact'),
            other: t('pdf.otherAnnotation'),
        };
        const type = shape.type === 'other' ? shape.type : toolOf(shape);
        return `${names[type]} · ${t('pdf.pageNumber', { pageNumber: page })}`;
    };
}

/** Who wrote an annotation or a reply, and when. Of an imported one, also who did elsewhere. */
export function Byline({
    author,
    time,
    importedFrom,
    children,
}: Pick<PdfAnnotation, 'author' | 'importedFrom'> & { time?: string; children?: ReactNode }) {
    const { t } = useUITranslation();
    const { formatDateTime } = useLocaleFormat();
    return (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-xs text-muted wrap-anywhere">
            {importedFrom && (
                <>
                    <bdi>{importedFrom.author ?? t('pdf.unknownAuthor')}</bdi>
                    {importedFrom.createdAt && <span>{formatDateTime(importedFrom.createdAt, SHORT_DATE)}</span>}
                    <span>{t('pdf.importedBy')}</span>
                </>
            )}
            <UserInfo userRef={author} showTitle size="sm" />
            {time && <span>{formatDateTime(time, SHORT_DATE)}</span>}
            {children}
        </div>
    );
}
