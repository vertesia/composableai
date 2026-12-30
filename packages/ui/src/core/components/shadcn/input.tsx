import { useUITranslation } from '@vertesia/ui/i18n';
import { cva, type VariantProps } from 'class-variance-authority';
import { CircleX } from 'lucide-react';
import type { ChangeEvent } from 'react';
import * as React from 'react';
import { cn } from '../libs/utils';
import { Button } from './button';

const variants = cva('max-w-full', {
    variants: {
        size: {
            xs: 'rounded py-1 text-xs rounded-xs',
            sm: 'rounded text-xs rounded-sm',
            md: 'rounded-md py-2 text-sm',
            lg: 'rounded-md text-base',
            xl: 'rounded-md py-2.5 text-lg',
        },
        variant: {
            default:
                'flex w-full rounded-md border border-input bg-background ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted focus-visible:outline-none focus-visible:ring-1 ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
            unstyled: 'block m-0 p-0 w-full border-0 focus:outline-hidden focus:ring-0 bg-transparent',
            noPadding:
                'block rounded-md border-0 bg-background shadow-2xs ring-1 ring-inset ring-ring placeholder:text-muted focus:ring-2 focus:ring-inset focus:ring-ring ring-offset-background',
            legacy: 'py-1.5 block rounded-md border-0 bg-background shadow-2xs ring-1 ring-inset ring-ring placeholder:text-muted focus:ring-2 focus:ring-inset focus:ring-ring ring-offset-background',
        },
    },
    defaultVariants: {
        size: 'md',
        variant: 'default',
    },
});

type InputVariant = 'default' | 'unstyled' | 'noPadding' | 'legacy';

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'onChange'> {
    size?: VariantProps<typeof variants>['size'];
    variant?: InputVariant;
    clearable?: boolean;
    value?: string;
    onChange?: (value: string) => void;
    /**
     * Convenience for `aria-invalid`. When true, sets aria-invalid="true" and styles via
     * the existing `aria-invalid:*` Tailwind utilities. Prefer this over passing aria-invalid
     * directly so consumers and FormItem can drive validity through a single prop.
     */
    invalid?: boolean;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
    (
        { className, type, size = 'md', variant = 'default', clearable = true, onChange, value, invalid, ...props },
        ref,
    ) => {
        const { t } = useUITranslation();

        const _onClear = () => {
            onChange?.('');
        };

        const _onChange = (ev: ChangeEvent<HTMLInputElement>) => {
            onChange?.(ev.target.value);
        };

        // Map `invalid` to aria-invalid unless the consumer already set it explicitly.
        const ariaInvalid = props['aria-invalid'] ?? (invalid ? true : undefined);

        return (
            <div className="w-full relative inline-block">
                <input
                    type={type}
                    className={cn(variants({ size, variant }), className, clearable && value ? 'pe-9' : '')}
                    ref={ref}
                    value={value == null ? '' : value}
                    onChange={_onChange}
                    {...props}
                    aria-invalid={ariaInvalid}
                />
                {/* Shown as long as there is text to clear, like the ghost icon buttons a field can hold. */}
                {clearable && value && !props.readOnly && !props.disabled && (
                    <Button
                        variant="ghost"
                        type="button"
                        data-action="clear"
                        onClick={_onClear}
                        className="absolute inset-e-1 top-1/2 size-7 -translate-y-1/2 p-0"
                        aria-label={t('input.clear')}
                    >
                        <CircleX />
                    </Button>
                )}
            </div>
        );
    },
);

Input.displayName = 'Input';

export { Input };
