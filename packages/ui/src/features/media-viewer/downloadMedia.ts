import type { ZenoClient } from '@vertesia/client';
import { isInMemoryUrl } from '../document-viewer/useBrowserFileUrl.js';

/**
 * Saves a file of the storage. What is played comes from another site, where a browser opens a link instead of saving it:
 * the storage is asked for a download. What the page holds already is saved as it is.
 */
export async function downloadMedia(
    files: Pick<ZenoClient['files'], 'getDownloadUrl'>,
    source: string,
    playedUrl: string,
    name = source.slice(source.lastIndexOf('/') + 1),
) {
    const url = isInMemoryUrl(playedUrl) ? playedUrl : (await files.getDownloadUrl(source, name, 'attachment')).url;
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
}
