import { File, FileSpreadsheet, FileText, Image, Music, Video } from 'lucide-react';
import { FileOff } from './FileOff';

/** Excel (`vnd.ms-excel`, `…spreadsheetml.sheet`), OpenDocument (`…opendocument.spreadsheet`), CSV and TSV. */
function isSpreadsheet(contentType: string) {
    return (
        contentType.includes('spreadsheet') ||
        contentType.includes('ms-excel') ||
        contentType === 'text/csv' ||
        contentType === 'text/tab-separated-values'
    );
}

function natureIcon(contentType?: string | null) {
    // No file at all: the object is only its properties, data rather than a file.
    if (contentType === null) return FileOff;
    if (!contentType) return File;
    if (contentType.startsWith('video/')) return Video;
    if (contentType.startsWith('image/')) return Image;
    if (contentType.startsWith('audio/')) return Music;
    // Before the documents: an xlsx's type holds "officedocument", a csv's starts with "text/".
    if (isSpreadsheet(contentType)) return FileSpreadsheet;
    if (contentType.startsWith('text/') || contentType === 'application/pdf' || contentType.includes('document')) {
        return FileText;
    }
    return File;
}

/**
 * An icon of what a content is (video, image, audio, spreadsheet, document, other file), from its MIME type.
 * Decorative.
 * `null` is an object without a file (only its properties): a crossed-out file. `undefined` is a file of an unknown
 * type, or nothing known yet: the plain file.
 */
export function ContentNatureIcon({ contentType, className }: { contentType?: string | null; className?: string }) {
    const Icon = natureIcon(contentType);
    return <Icon className={className} aria-hidden="true" />;
}

/**
 * The value `ContentNatureIcon` takes for an object: its file's MIME type, or `null` when it has no file. The search
 * sends an empty `content` for an object without a file, the object itself none: both are no file.
 */
export function objectContentType(object: {
    content?: { type?: string; source?: string } | null;
}): string | null | undefined {
    const { content } = object;
    return content?.source || content?.type ? content.type : null;
}
