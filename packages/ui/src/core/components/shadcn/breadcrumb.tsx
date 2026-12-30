import { useUITranslation } from '@vertesia/ui/i18n';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import * as React from 'react';

import { cn } from '../libs/utils';
import { Button } from './button';

interface BreadcrumbProps {
    label: string | React.ReactNode;
    href?: string;
    onClick?: () => void;
}
interface BreadcrumbItemProps {
    path: BreadcrumbProps[];
    className?: string;
    maxItems?: number;
    separator?: React.ReactNode;
    /** Mark up the last item, the current page, as the page's `h1`. It keeps the breadcrumb look. */
    currentAsHeading?: boolean;
}
export function Breadcrumbs({ path, maxItems = 3, className, separator, currentAsHeading }: BreadcrumbItemProps) {
    const items = path || [];

    const renderBreadcrumbItem = (item: BreadcrumbProps, isLast: boolean) => {
        const content = renderBreadcrumbContent(item);
        // Preflight resets heading size and weight, so the h1 looks like the item it wraps.
        return currentAsHeading && isLast ? <h1 className="flex items-center">{content}</h1> : content;
    };

    const renderBreadcrumbContent = (item: BreadcrumbProps) => {
        const shortenedLabel =
            typeof item.label === 'string' && item.label.length > 20 ? `${item.label.slice(0, 17)}...` : item.label;
        if (item.onClick) {
            return (
                <BreadcrumbButton
                    onClick={item.onClick}
                    href={item.href}
                    title={typeof item.label === 'string' ? item.label : undefined}
                >
                    {shortenedLabel}
                </BreadcrumbButton>
            );
        } else if (item.href) {
            return (
                <BreadcrumbButton href={item.href} title={typeof item.label === 'string' ? item.label : undefined}>
                    {shortenedLabel}
                </BreadcrumbButton>
            );
        } else {
            return <BreadcrumbPage>{shortenedLabel}</BreadcrumbPage>;
        }
    };

    if (items.length <= maxItems) {
        return (
            <Breadcrumb className={cn('w-full flex items-center', className)}>
                <BreadcrumbList>
                    {items.map((item, index) => (
                        <React.Fragment key={`crumb-${index}`}>
                            <BreadcrumbItem>{renderBreadcrumbItem(item, index === items.length - 1)}</BreadcrumbItem>
                            {index < items.length - 1 && (
                                <BreadcrumbSeparator>
                                    {separator ?? <ChevronRight className="cn-rtl-flip" />}
                                </BreadcrumbSeparator>
                            )}
                        </React.Fragment>
                    ))}
                </BreadcrumbList>
            </Breadcrumb>
        );
    }

    const lastThreeItems = items.slice(-(maxItems - 1));

    return (
        <Breadcrumb className={cn('w-full flex items-center', className)}>
            <BreadcrumbList>
                <BreadcrumbItem>
                    <BreadcrumbEllipsis />
                </BreadcrumbItem>
                <BreadcrumbSeparator>{separator ?? <ChevronRight className="cn-rtl-flip" />}</BreadcrumbSeparator>

                {lastThreeItems.map((item, index) => (
                    <React.Fragment key={`crumb-${index}`}>
                        <BreadcrumbItem>
                            {renderBreadcrumbItem(item, index === lastThreeItems.length - 1)}
                        </BreadcrumbItem>
                        {index < lastThreeItems.length - 1 && (
                            <BreadcrumbSeparator>
                                {separator ?? <ChevronRight className="cn-rtl-flip" />}
                            </BreadcrumbSeparator>
                        )}
                    </React.Fragment>
                ))}
            </BreadcrumbList>
        </Breadcrumb>
    );
}

const Breadcrumb = React.forwardRef<
    HTMLElement,
    React.ComponentPropsWithoutRef<'nav'> & {
        separator?: React.ReactNode;
    }
>(({ ...props }, ref) => {
    const { t } = useUITranslation();
    return <nav ref={ref} aria-label={t('layout.breadcrumbs')} {...props} />;
});
Breadcrumb.displayName = 'Breadcrumb';

const BreadcrumbList = React.forwardRef<HTMLOListElement, React.ComponentPropsWithoutRef<'ol'>>(
    ({ className, ...props }, ref) => (
        <ol
            ref={ref}
            className={cn(
                'flex flex-wrap items-center gap-1.5 wrap-break-word text-sm text-muted sm:gap-2.5',
                className,
            )}
            {...props}
        />
    ),
);
BreadcrumbList.displayName = 'BreadcrumbList';

const BreadcrumbItem = React.forwardRef<HTMLLIElement, React.ComponentPropsWithoutRef<'li'>>(
    ({ className, ...props }, ref) => (
        <li ref={ref} className={cn('inline-flex items-center gap-1.5 text-muted', className)} {...props} />
    ),
);
BreadcrumbItem.displayName = 'BreadcrumbItem';

const BreadcrumbLink = React.forwardRef<
    HTMLAnchorElement,
    React.ComponentPropsWithoutRef<'a'> & {
        asChild?: boolean;
    }
>(({ asChild, className, ...props }, ref) => {
    return <a ref={ref} className={cn('transition-colors hover:text-muted', className)} {...props} />;
});
BreadcrumbLink.displayName = 'BreadcrumbLink';

const BreadcrumbButton = React.forwardRef<
    HTMLButtonElement,
    React.ComponentPropsWithoutRef<'button'> & {
        href?: string;
    }
>(({ className, href, onClick, ...props }, ref) => {
    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        if (onClick) {
            onClick(e);
        }
    };

    return (
        <Button
            variant="ghost"
            size={'md'}
            ref={ref}
            className={cn('p-0! hover:underline! hover:bg-background!', className)}
            onClick={handleClick}
            {...props}
        />
    );
});
BreadcrumbButton.displayName = 'BreadcrumbButton';

const BreadcrumbPage = React.forwardRef<HTMLSpanElement, React.ComponentPropsWithoutRef<'span'>>(
    ({ className, ...props }, ref) => (
        <span ref={ref} aria-current="page" className={cn('font-normal text-foreground', className)} {...props} />
    ),
);
BreadcrumbPage.displayName = 'BreadcrumbPage';

const BreadcrumbSeparator = ({ children, className, ...props }: React.ComponentProps<'li'>) => (
    <li role="presentation" aria-hidden="true" className={cn('[&>svg]:w-3.5 [&>svg]:h-3.5', className)} {...props}>
        {children ?? <ChevronRight className="cn-rtl-flip" />}
    </li>
);
BreadcrumbSeparator.displayName = 'BreadcrumbSeparator';

const BreadcrumbEllipsis = ({ className, ...props }: React.ComponentProps<'span'>) => {
    const { t } = useUITranslation();
    return (
        <span
            role="presentation"
            aria-hidden="true"
            className={cn('flex h-9 w-9 items-center justify-center', className)}
            {...props}
        >
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">{t('agent.moreTabs')}</span>
        </span>
    );
};
BreadcrumbEllipsis.displayName = 'BreadcrumbEllipsis';
