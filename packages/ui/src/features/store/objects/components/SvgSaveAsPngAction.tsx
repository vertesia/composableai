import { type ContentObject, Permission } from '@vertesia/common';
import { errorMessage, useToast } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import { ImageDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { rasterizeSvg } from '../../../media-viewer/svgRaster.js';
import { SecureButton } from '../../../permissions/SecureButton.js';
import { SelectContentTypeModal } from '../../types/SelectContentTypeModal.js';

/**
 * Longest side of the saved PNG, in pixels. 4096 × 4096 is the largest canvas area iOS Safari draws;
 * an SVG declaring more is scaled down to fit.
 */
const MAX_PNG_SIDE = 4096;

interface SvgSaveAsPngActionProps {
    object: ContentObject;
}

/** Saves a PNG picture of an SVG object as a new document, drawn in the fonts the SVG names. */
export function SvgSaveAsPngAction({ object }: SvgSaveAsPngActionProps) {
    const { t } = useUITranslation();
    const { store, client } = useUserSession();
    const toast = useToast();
    const navigate = useNavigate();
    const [isOpen, setIsOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    const save = async (typeId: string | null | undefined) => {
        setIsOpen(false);
        const source = object.content?.source;
        if (typeId === undefined || !source || isSaving) return;
        setIsSaving(true);
        try {
            const svg = await new Response(await client.files.downloadFile(source)).blob();
            const png = await rasterizeSvg(svg, { maxSide: MAX_PNG_SIDE, embedFonts: true });
            // Named after the object, as its title shows it, like a copy saved from the SVG editor.
            const name = (object.name || object.content?.name || 'image').replace(/\.svg$/i, '').trim() || 'image';
            const created = await store.objects.create({
                type: typeId || undefined,
                // In the SVG's folder, beside it.
                location: object.location,
                content: new File([png], `${name}.png`, { type: 'image/png' }),
            });
            toast({ status: 'success', title: t('store.svgSavedAsPng'), duration: 3000 });
            if (mounted.current) navigate(`/objects/${created.id}`);
        } catch (error: unknown) {
            toast({
                status: 'error',
                title: t('store.errorSavingSvgAsPng'),
                description: errorMessage(error),
                duration: 5000,
            });
        } finally {
            if (mounted.current) setIsSaving(false);
        }
    };

    return (
        <>
            <SecureButton
                permission={Permission.content_write}
                variant="ghost"
                size="sm"
                onClick={() => setIsOpen(true)}
                isLoading={isSaving}
                title={t('store.saveSvgAsPng')}
                aria-label={t('store.saveSvgAsPng')}
                className="h-8 w-8 p-0"
            >
                <ImageDown className="size-4" />
            </SecureButton>
            <SelectContentTypeModal
                isOpen={isOpen}
                onClose={(typeId) => void save(typeId)}
                title={t('store.saveSvgAsPng')}
            >
                <div className="text-sm">{t('store.saveSvgAsPngDescription')}</div>
            </SelectContentTypeModal>
        </>
    );
}
