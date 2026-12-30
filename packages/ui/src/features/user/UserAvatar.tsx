import type { AuthTokenPayload, UserRef } from '@vertesia/common';
import { useUITranslation } from '@vertesia/ui/i18n';

/**
 * UserAvatar
 * Show user picture, name and email
 **/

export function UserAvatar({ user }: { user: AuthTokenPayload | UserRef }) {
    const { t } = useUITranslation();
    const userPicture = () => {
        if (!user.picture) {
            const initials = user.name
                .split(' ')
                .map((n) => n[0])
                .join('');
            return (
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary">
                    <span className="text-sm font-medium leading-none text-white">{initials}</span>
                </span>
            );
        } else {
            return <img className="inline-block h-9 w-9 rounded-full" src={user.picture} alt={user.name} />;
        }
    };

    return (
        <div className="flex items-center">
            <div className="w-9 h-9">{userPicture()}</div>
            <div className="ms-3">
                <p className="text-sm font-medium text-foreground group-hover:text-foreground">
                    {user.name ?? t('user.deletedUser')}
                </p>
                <p className="text-xs font-medium text-muted group-hover:text-foreground">
                    {user.email ?? t('user.deletedUser')}
                </p>
            </div>
        </div>
    );
}
