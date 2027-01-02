import { Button, FormItem, Input } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { Timer } from 'lucide-react';
import { useContext } from 'react';
import { formatTime, PlayerContext } from './time.js';

interface TimeFieldProps {
    label: string;
    /** As it is typed: see `parseTime`. */
    value: string;
    onChange: (value: string) => void;
    /** Shown while it is empty. */
    placeholder?: string;
    error?: string;
    readOnly?: boolean;
}

/** A time of the video or the sound that is played beside it, typed or taken from the player. */
export function TimeField({ label, value, onChange, placeholder = '0:00', error, readOnly }: TimeFieldProps) {
    const { t } = useUITranslation();
    const player = useContext(PlayerContext);
    const useCurrent = t('pdf.useCurrentTime');
    return (
        <div className="flex min-w-0 items-start gap-1">
            <FormItem label={label} error={error}>
                <Input
                    value={value}
                    onChange={onChange}
                    clearable={false}
                    readOnly={readOnly}
                    placeholder={placeholder}
                    size="sm"
                />
            </FormItem>
            {player && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="mt-7 shrink-0 px-1.5"
                    title={useCurrent}
                    aria-label={`${useCurrent}: ${label}`}
                    isDisabled={readOnly}
                    onClick={() => onChange(formatTime(player.getTime()))}
                >
                    <Timer />
                </Button>
            )}
        </div>
    );
}
