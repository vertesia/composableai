import { Button } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { XIcon } from 'lucide-react';
import type React from 'react';
import { useEffect, useState } from 'react';

interface SlideInPanelProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
    width?: string;
}

export default function SlideInPanel({ isOpen, onClose, title, children, width = '320px' }: SlideInPanelProps) {
    const { t } = useUITranslation();
    const [mounted, setMounted] = useState(false);

    // Handle animation timing
    useEffect(() => {
        if (isOpen) {
            setMounted(true);
        } else {
            const timer = setTimeout(() => {
                setMounted(false);
            }, 300); // Match transition duration
            return () => clearTimeout(timer);
        }
    }, [isOpen]);

    if (!mounted && !isOpen) {
        return null;
    }

    const panelTranslateClass = isOpen ? 'translate-x-0' : 'translate-x-full rtl:-translate-x-full'; // rtl-ok: mirrored inline-end transform

    return (
        <>
            {/* Backdrop overlay */}
            <Button
                variant="unstyled"
                size="none"
                aria-label={t('layout.closePanel')}
                tabIndex={-1}
                className={`!fixed inset-0 bg-foreground/20 z-40 transition-opacity duration-300 ${
                    isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
                onClick={onClose}
            />

            {/* Slide-in panel */}
            <div
                className={`fixed top-0 inset-e-0 bottom-0 z-50 bg-card text-card-foreground shadow-lg border-s border-border transition-transform duration-300 ease-in-out ${panelTranslateClass}`}
                style={{ width }}
            >
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b border-border">
                    <h3 className="font-medium text-foreground">{title}</h3>
                    <Button
                        variant="unstyled"
                        className="p-1 text-muted hover:text-foreground rounded-full"
                        onClick={onClose}
                        aria-label={t('agent.close')}
                    >
                        <XIcon className="h-5 w-5" />
                    </Button>
                </div>

                {/* Content */}
                <div className="p-4 overflow-y-auto" style={{ height: 'calc(100% - 57px)' }}>
                    {children}
                </div>
            </div>
        </>
    );
}
