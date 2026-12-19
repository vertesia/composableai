import { VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { SVGProps } from 'react';

/** The external systems whose files a content source syncs, by the scheme of `content.source`. */
export type ExternalSourceSystem = 'sharepoint' | 'box' | 'google-drive' | 's3' | 'gcs' | 'azure-blob';

/** The system a document's `content.source` points to, or undefined for content stored in Vertesia. */
export function externalSourceSystem(source: string | undefined): ExternalSourceSystem | undefined {
    if (!source) return undefined;
    if (source.startsWith('google-drive://')) return 'google-drive';
    if (source.startsWith('sharepoint://')) return 'sharepoint';
    if (source.startsWith('box://')) return 'box';
    // Bucket sources. Plain `s3://`, `gs://` and `az://` URIs are content Vertesia manages, not a source.
    if (source.startsWith('s3-source://')) return 's3';
    if (source.startsWith('gcp-source://')) return 'gcs';
    if (source.startsWith('az-source://')) return 'azure-blob';
    return undefined;
}

// Brand marks keep their own colors, like the sign-in provider icons.
function SharePointMark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <circle cx="12.5" cy="7" r="6" fill="#036C70" />
            <circle cx="17.5" cy="13" r="5" fill="#1A9BA1" />
            <circle cx="13" cy="18.5" r="4" fill="#37C6D0" />
            <rect x="1" y="6" width="12" height="12" rx="2" fill="#03787C" />
            <path
                d="M9.6 9.4c-.5-.5-1.3-.8-2.3-.8-1.3 0-2.2.6-2.2 1.6 0 2.2 4.8 1.3 4.8 3.7 0 1-.9 1.8-2.4 1.8-1.1 0-2-.4-2.6-1"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="1.5"
                strokeLinecap="round"
            />
        </svg>
    );
}

function BoxMark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <rect x="2" y="2" width="20" height="20" rx="4" fill="#0061D5" />
            <path d="M8 6v11" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            <circle cx="12" cy="13.5" r="3.5" fill="none" stroke="#FFFFFF" strokeWidth="2" />
        </svg>
    );
}

function GoogleDriveMark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <path d="M8 3h8l-9 16H1z" fill="#34A853" />
            <path d="M8 3h8l7 13h-8z" fill="#FBBC04" />
            <path d="M8.5 14.5H23l-4 7H4.5z" fill="#4285F4" />
        </svg>
    );
}

// Generic storage glyphs for buckets, each in its provider's color.
function S3Mark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <ellipse cx="12" cy="5" rx="9" ry="3" fill="#E7157B" />
            <path
                d="M3 5l2.2 14.2C5.5 20.8 8.4 22 12 22s6.5-1.2 6.8-2.8L21 5c0 1.7-4 3-9 3S3 6.7 3 5z"
                fill="#8C4FFF"
            />
        </svg>
    );
}

function GcsMark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <rect x="2" y="3" width="20" height="8" rx="2" fill="#4285F4" />
            <rect x="2" y="13" width="20" height="8" rx="2" fill="#1A73E8" />
            <circle cx="17.5" cy="7" r="1.5" fill="#FFFFFF" />
            <circle cx="17.5" cy="17" r="1.5" fill="#FFFFFF" />
        </svg>
    );
}

function AzureBlobMark(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
            <rect x="2" y="3" width="20" height="18" rx="2" fill="#0078D4" />
            <rect x="5" y="7" width="6" height="4" rx="1" fill="#FFFFFF" />
            <rect x="13" y="7" width="6" height="4" rx="1" fill="#FFFFFF" />
            <rect x="5" y="13" width="6" height="4" rx="1" fill="#FFFFFF" />
            <rect x="13" y="13" width="6" height="4" rx="1" fill="#50E6FF" />
        </svg>
    );
}

const MARKS = {
    sharepoint: SharePointMark,
    box: BoxMark,
    'google-drive': GoogleDriveMark,
    s3: S3Mark,
    gcs: GcsMark,
    'azure-blob': AzureBlobMark,
} as const;

interface ContentSourceIconProps {
    /** The document's `content.source`. */
    source: string | undefined;
    className?: string;
}

/**
 * The mark of the external system a document is synced from (SharePoint, Box, Google Drive or a bucket), with a
 * tooltip. Renders nothing for a document stored in Vertesia.
 */
export function ContentSourceIcon({ source, className = 'size-4 shrink-0' }: ContentSourceIconProps) {
    const { t } = useUITranslation();
    const system = externalSourceSystem(source);
    if (!system) return null;
    const Mark = MARKS[system];
    // Literal keys, so that the locale extraction finds them.
    const labels: Record<ExternalSourceSystem, string> = {
        sharepoint: t('store.syncedFromSharePoint'),
        box: t('store.syncedFromBox'),
        'google-drive': t('store.syncedFromGoogleDrive'),
        s3: t('store.syncedFromS3'),
        gcs: t('store.syncedFromGcs'),
        'azure-blob': t('store.syncedFromAzureBlob'),
    };
    const label = labels[system];
    return (
        <VTooltip description={label} asChild>
            <span role="img" aria-label={label} className="inline-flex">
                <Mark className={className} />
            </span>
        </VTooltip>
    );
}
