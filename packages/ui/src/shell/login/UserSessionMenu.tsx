import { type AuthTokenPayload, Permission } from '@vertesia/common';
import {
    Avatar,
    Button,
    MenuList,
    ModeToggle,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Spinner,
    VTooltip,
} from '@vertesia/ui/core';
import { useUserPermissions } from '@vertesia/ui/features';
import { useNavigate } from '@vertesia/ui/router';
import { useUserSession } from '@vertesia/ui/session';
import clsx from 'clsx';
import { type ReactNode, useState } from 'react';
import { useUITranslation } from '../../i18n/index.js';
import SignInModal from './SignInModal';
import InfoList from './UserInfo';

interface UserSessionMenuProps {
    name?: string;
    picture?: string;
    user?: AuthTokenPayload;
    /** Where the host app publishes its third-party notices. The menu links them only when it is set. */
    noticesUrl?: string;
    /** Tooltip shown on the menu trigger. */
    tooltip?: ReactNode;
}
export function UserSessionMenu({ noticesUrl, tooltip }: UserSessionMenuProps) {
    const { user, isLoading } = useUserSession();
    const [showModal, setShowModal] = useState(false);

    if (isLoading) {
        return <Spinner />;
    } else if (!user) {
        return (
            <>
                <Button onClick={() => setShowModal(true)}>Sign In</Button>
                <SignInModal isOpen={showModal} onClose={() => setShowModal(false)} />
            </>
        );
    } else {
        return (
            <div className="px-3">
                <UserSessionPopup asMenuTrigger noticesUrl={noticesUrl} tooltip={tooltip} />
            </div>
        );
    }
}

interface UserSessionPopupProps {
    asMenuTrigger?: boolean;
    className?: string;
    noticesUrl?: string;
    tooltip?: ReactNode;
}
function UserSessionPopup({ className, asMenuTrigger = false, noticesUrl, tooltip }: UserSessionPopupProps) {
    const session = useUserSession();
    const navigate = useNavigate();
    const perms = useUserPermissions();
    const { t } = useUITranslation();
    const { user } = session;
    if (!session || !user) return null;

    const isProjectManager = perms.hasPermission(Permission.project_admin);

    return (
        <Popover click>
            <VTooltip description={tooltip} asChild>
                <PopoverTrigger asChild>
                    {/* Raw button: the Radix triggers (asChild) spread their props and ref onto it. */}
                    <button
                        type="button"
                        aria-label={t('login.userMenu')}
                        className={clsx(
                            className,
                            'flex items-center justify-start',
                            asMenuTrigger && 'cursor-pointer',
                        )}
                    >
                        <Avatar
                            size="sm"
                            color="bg-attention text-attention"
                            shape="circle"
                            className=""
                            /*src={picture} */
                            name={user?.name}
                        />
                    </button>
                </PopoverTrigger>
            </VTooltip>
            <PopoverContent align="start" className="w-[280px] mx-2 my-1 p-0">
                <div className="divide-y divide-border">
                    <div className="py-2 ps-2">
                        <p className="px-4 text-foreground mb-1">{user?.name ?? 'Unknown'}</p>
                        <p className="px-4 text-xs text-muted">{user?.email ?? ''}</p>
                    </div>
                    <div className="w-full p-1">
                        <InfoList />
                    </div>
                    <div className="py-2 ps-2">
                        <ModeToggle />
                    </div>
                    <div className="py-2">
                        <MenuList>
                            {isProjectManager && (
                                <MenuList.Item
                                    className="px-2"
                                    onClick={() => navigate('/settings', { replace: true })}
                                >
                                    Settings
                                </MenuList.Item>
                            )}
                            {noticesUrl && (
                                <MenuList.Item
                                    className="px-2"
                                    href={noticesUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {t('login.openSourceNotices')}
                                </MenuList.Item>
                            )}
                            <MenuList.Item className="px-2" onClick={() => session.logout()}>
                                Sign out
                            </MenuList.Item>
                        </MenuList>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}
