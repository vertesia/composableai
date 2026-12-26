import type { ContentObject } from '@vertesia/common';
import { Button, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Download } from 'lucide-react';
import { useDownloadFile } from '../store/objects/components/useDownloadFile.js';

interface DownloadPopoverProps {
    object: Pick<ContentObject, 'id' | 'metadata'>;
}

function getTextStoragePath(metadata: ContentObject['metadata']): string | undefined {
    if (!metadata || typeof metadata !== 'object') return undefined;
    const processor = (metadata as { content_processor?: { text_storage_path?: unknown } }).content_processor;
    return typeof processor?.text_storage_path === 'string' && processor.text_storage_path
        ? processor.text_storage_path
        : undefined;
}

export function DownloadPopover({ object }: DownloadPopoverProps) {
    const { t } = useUITranslation();
    const { client } = useUserSession();
    const { downloadFromContentSource } = useDownloadFile({ client, toast: useToast() });
    const textPath = getTextStoragePath(object.metadata) ?? `magic-pdf/${object.id}/document.md`;
    const onDownload = () => void downloadFromContentSource(textPath, 'document.md');

    return (
        <Button variant="ghost" size="xs" onClick={onDownload} title={t('pdf.download')}>
            <Download className="size-4" />
        </Button>
    );
}
