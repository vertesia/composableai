import { File, FileText, Image, Music, Video } from 'lucide-react';

function natureIcon(contentType?: string) {
    if (!contentType) return File;
    if (contentType.startsWith('video/')) return Video;
    if (contentType.startsWith('image/')) return Image;
    if (contentType.startsWith('audio/')) return Music;
    if (contentType.startsWith('text/') || contentType === 'application/pdf' || contentType.includes('document')) {
        return FileText;
    }
    return File;
}

/** An icon of what a content is (video, image, audio, document, other file), from its MIME type. Decorative. */
export function ContentNatureIcon({ contentType, className }: { contentType?: string; className?: string }) {
    const Icon = natureIcon(contentType);
    return <Icon className={className} aria-hidden="true" />;
}
