import type { VertesiaClient } from '@vertesia/client';
import { type ApiKey, PrincipalType, type ServiceAccount, type User, type UserGroup } from '@vertesia/common';
import { Avatar, CloudIcon, errorMessage, SvgAvatar, Table, useFetch, VTooltip } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { useUserSession } from '@vertesia/ui/session';
import { Users, Users2 } from 'lucide-react';
import type { ReactNode } from 'react';

const USER_CACHE: Record<string, Promise<User>> = {};
const GROUP_CACHE: Record<string, Promise<UserGroup>> = {};
const APIKEY_CACHE: Record<string, Promise<ApiKey>> = {};
const SERVICE_ACCOUNT_CACHE: Record<string, Promise<ServiceAccount | undefined>> = {};

function isNotFoundError(error: unknown) {
    return typeof error === 'object' && error !== null && 'status' in error && error.status === 404;
}

function isForbiddenError(error: unknown) {
    return typeof error === 'object' && error !== null && 'status' in error && error.status === 403;
}

function cachedFetch<T>(cache: Record<string, Promise<T>>, key: string, fetcher: () => Promise<T>): Promise<T> {
    let entry = cache[key];
    if (!entry) {
        entry = fetcher().catch((err) => {
            if (!isNotFoundError(err)) {
                delete cache[key]; // evict transient failures so retries work
            }
            throw err;
        });
        cache[key] = entry;
    }
    return entry;
}

/**
 * Fetch the user information given a user reference.
 * The reference has the format: `type:id`. A special reference `system` is used to refer to the system user.
 * @param userRef
 */
export function useFetchUserInfo(userId: string) {
    const { client } = useUserSession();

    return useFetch(() => cachedFetch(USER_CACHE, userId, () => client.users.retrieve(userId)), {
        deps: [userId],
        condition: () => !!userId,
    });
}

/**
 * Fetch the group information given a group ID.
 * @param groupId
 */
export function useFetchGroupInfo(groupId: string) {
    const { client } = useUserSession();

    return useFetch(() => cachedFetch(GROUP_CACHE, groupId, () => client.iam.groups.retrieve(groupId)), {
        deps: [groupId],
        condition: () => !!groupId,
    });
}

/**
 * Fetch the API key information given a key ID.
 * @param keyId
 */
export function useFetchApiKeyInfo(keyId: string) {
    const { client } = useUserSession();

    return useFetch(() => cachedFetch(APIKEY_CACHE, keyId, () => client.apikeys.retrieve(keyId)), {
        deps: [keyId],
        condition: () => !!keyId,
    });
}

/** A service account of the organization, or undefined: only administrators may read one, and a deleted one is gone. */
async function findServiceAccount(client: VertesiaClient, id: string): Promise<ServiceAccount | undefined> {
    try {
        return await client.serviceAccounts.retrieve(id);
    } catch (error: unknown) {
        if (isNotFoundError(error) || isForbiddenError(error)) return undefined;
        throw error;
    }
}

/** Fetch a service account of the organization. Without `data`, show the ID. */
export function useFetchServiceAccountInfo(serviceAccountId: string) {
    const { client } = useUserSession();

    return useFetch(
        () => cachedFetch(SERVICE_ACCOUNT_CACHE, serviceAccountId, () => findServiceAccount(client, serviceAccountId)),
        {
            deps: [serviceAccountId],
            condition: () => !!serviceAccountId,
        },
    );
}

/** Whether the ID is the one of a record: a service of the platform has a name there. */
function hasServiceAccountRecord(id: string): boolean {
    return /^[a-f0-9]{24}$/.test(id);
}

/** An ID to show in place of a name: whole when somebody chose it, else the end of a generated one. */
function serviceAccountIdLabel(id: string): string {
    return hasServiceAccountRecord(id) || id.includes(':') ? `~${id.slice(-6)}` : id;
}

function AvatarPlaceholder() {
    return <div className="size-8" />;
}

function CloudAvatar({ size, color, className }: { size: InfoProps['size']; color: string; className?: string }) {
    return (
        <SvgAvatar size={size} color={color} className={`p-1.5 ${className || ''}`}>
            <CloudIcon className="size-full" />
        </SvgAvatar>
    );
}

interface InfoProps {
    showTitle?: boolean;
    size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
}

/**
 * Someone an agent acts for: their avatar, with the agent's mark (a cloud) at its bottom corner, as a status dot
 * sits on an avatar. Who first, then by what means; the tooltip says it in words.
 */
function AgentBadge({ size = 'md', children }: { size?: InfoProps['size']; children: ReactNode }) {
    const badgeSize = size === 'sm' ? 'size-3' : size === 'md' ? 'size-3.5' : 'size-4';
    return (
        <span className="relative inline-flex shrink-0">
            {children}
            <span
                className={`absolute -inset-e-0.5 -bottom-0.5 flex ${badgeSize} items-center justify-center rounded-full bg-info p-px text-info ring-2 ring-background`}
            >
                <CloudIcon className="size-full" />
            </span>
        </span>
    );
}

function SystemAvatar({ showTitle = false, size = 'md' }: InfoProps) {
    const { t } = useUITranslation();
    return (
        <UserPopoverPanel title={t('user.systemUser')} description={t('user.systemUserDescription')}>
            <div className="flex gap-2 items-center">
                <Avatar size={size} />
                {showTitle && <div className="text-sm font-semibold">{t('user.systemUser')}</div>}
            </div>
        </UserPopoverPanel>
    );
}

function ProjectMembersAvatar({ showTitle = false, size = 'md' }: InfoProps) {
    const { t } = useUITranslation();
    return (
        <UserPopoverPanel title={t('user.allProjectMembers')} description={t('user.allProjectMembersDescription')}>
            <div className="flex gap-2 items-center">
                {/* Like a person's avatar: a circle of the same size, the icon on light grey. */}
                <SvgAvatar size={size} color="bg-muted text-muted" className="p-1.5">
                    <Users2 className="size-full" aria-hidden="true" />
                </SvgAvatar>
                {showTitle && <div className="text-sm font-semibold">{t('user.allProjectMembers')}</div>}
            </div>
        </UserPopoverPanel>
    );
}
interface ServiceInfoProps extends InfoProps {
    accountId: string;
    name?: string;
}
function FetchedServiceAccountAvatar(props: ServiceInfoProps) {
    const { data } = useFetchServiceAccountInfo(props.accountId);
    return <ServiceAccountAvatar {...props} name={data?.name} />;
}

function ServiceAccountAvatar({ accountId, name, showTitle = false, size = 'md' }: ServiceInfoProps) {
    const { t } = useUITranslation();
    const description = (
        <>
            <div>{t('user.serviceAccountDescription')}</div>
            <div className="break-all">
                <span className="font-semibold">{t('user.id')}</span> {accountId}
            </div>
        </>
    );

    return (
        <UserPopoverPanel title={name ?? t('user.serviceAccount')} description={description}>
            <div className="flex flex-row items-center gap-2">
                <CloudAvatar size={size} color="bg-attention text-attention" />
                {showTitle && (
                    <div className="text-sm font-semibold truncate">
                        {name ?? `${t('user.serviceAccount')} : ${serviceAccountIdLabel(accountId)}`}
                    </div>
                )}
            </div>
        </UserPopoverPanel>
    );
}

interface EmailAgentAvatarProps extends InfoProps {
    email: string;
}
function EmailAgentAvatar({ email, showTitle = false, size = 'md' }: EmailAgentAvatarProps) {
    const { t } = useUITranslation();

    const description = (
        <>
            <div>{t('user.agentOnBehalfOf')}</div>
            <div className="break-all">
                <span className="font-semibold">{t('user.email')}</span> {email}
            </div>
        </>
    );
    return (
        <UserPopoverPanel title={t('user.emailAgent')} description={description}>
            <div className="flex items-center gap-2">
                <AgentBadge size={size}>
                    <Avatar name={email} size={size} />
                </AgentBadge>
                {showTitle && (
                    <div className="text-sm font-semibold truncate">{t('user.agentFor', { name: email })}</div>
                )}
            </div>
        </UserPopoverPanel>
    );
}

interface AgentAvatarProps extends InfoProps {
    agentId: string; // Format: accountId:projectId:timestamp
    onBehalfOfType?: string;
    onBehalfOfId?: string;
    isScheduleAgent?: boolean;
}
function AgentAvatar({
    agentId,
    onBehalfOfType,
    onBehalfOfId,
    showTitle = false,
    size = 'md',
    isScheduleAgent = false,
}: AgentAvatarProps) {
    const { t } = useUITranslation();
    // Hooks run unconditionally per React rules; an empty id skips the fetch, so only the principal's own
    // endpoint is called (a user id never reaches /apikeys, nor a key id /users).
    const shouldFetchUser = onBehalfOfType === 'user' && !!onBehalfOfId;
    const shouldFetchApiKey = onBehalfOfType === 'apikey' && !!onBehalfOfId;

    const userResult = useFetchUserInfo(shouldFetchUser ? onBehalfOfId : '');
    const apiKeyResult = useFetchApiKeyInfo(shouldFetchApiKey ? onBehalfOfId : '');

    // useFetch keeps its last data when its id becomes empty, so drop a result fetched for an earlier principal.
    const user = shouldFetchUser ? userResult.data : undefined;
    const apiKey = shouldFetchApiKey ? apiKeyResult.data : undefined;

    // Determine title and description
    const shortenedAgentId = agentId.slice(-6);
    const title = user
        ? t('user.agentOnBehalfOf')
        : apiKey
          ? t('user.agentOnBehalfOfApiKey')
          : `${t('user.serviceAccount')}~${shortenedAgentId}`;
    const _title = isScheduleAgent ? t('user.schedule', { title }) : title;

    const description = (
        <div className="space-y-2">
            {user && (
                <div className="flex items-center gap-2">
                    <Avatar src={user.picture} name={user.name} size="sm" />
                    <div>
                        <div className="font-medium">{user.name || user.email}</div>
                        {user.email && user.name && <div className="break-all">{user.email}</div>}
                    </div>
                </div>
            )}
            {apiKey && (
                <div>
                    <div className="font-medium">{apiKey.name}</div>
                    <div className="break-all">{t('user.keyId', { id: apiKey.id })}</div>
                </div>
            )}
            {!user && !apiKey && (
                <>
                    <div>{t('user.serviceAccountDescription')}</div>
                    <div className="break-all">
                        <span className="font-semibold">{t('user.id')}</span> {agentId}
                    </div>
                </>
            )}
        </div>
    );

    return (
        <UserPopoverPanel title={_title} description={description}>
            <div className="flex items-center gap-2">
                {/* The person or key it acts for, with the agent's mark; the agent alone without one. */}
                {user ? (
                    <AgentBadge size={size}>
                        <Avatar src={user.picture} name={user.name} size={size} />
                    </AgentBadge>
                ) : apiKey ? (
                    <AgentBadge size={size}>
                        <Avatar name="API" color="bg-secondary text-secondary" size={size} />
                    </AgentBadge>
                ) : (
                    <CloudAvatar size={size} color="bg-info text-info" />
                )}
                {showTitle && (
                    <div className="text-sm font-semibold truncate">
                        {user
                            ? t('user.agentFor', { name: user.name || user.email })
                            : apiKey
                              ? t('user.agentFor', { name: apiKey.name })
                              : title}
                    </div>
                )}
            </div>
        </UserPopoverPanel>
    );
}

interface ErrorInfoProps extends InfoProps {
    title: string;
    error: unknown;
}
function ErrorAvatar({ title, error, showTitle = false, size = 'md' }: ErrorInfoProps) {
    return (
        <UnknownAvatar
            title={title}
            message={errorMessage(error)}
            color="bg-destructive text-destructive"
            showTitle={showTitle}
            size={size}
        />
    );
}

function MissingPrincipalAvatar({ showTitle = false, size = 'md', color }: InfoProps & { color?: string }) {
    const { t } = useUITranslation();
    return (
        <UnknownAvatar
            title={t('user.unknownUser')}
            message={t('user.unknownUserDescription')}
            color={color}
            showTitle={showTitle}
            size={size}
        />
    );
}

interface UserInfoProps extends InfoProps {
    /**
     * The user reference is a string that contains the type and id of the user.
     *
     * The format is: `type:id`, where "type" is the {@link PrincipalType} and the "id" is the
     * object ID in the database.
     *
     * @example user:123
     * @example service_account:123
     * @example apikey:123
     * @example project:* (all project members — synthetic principal used in ACLs)
     */
    userRef: string | undefined;
}
export function UserInfo({ userRef, showTitle = false, size = 'md' }: UserInfoProps) {
    const { t } = useUITranslation();
    if (!userRef) {
        return (
            <UnknownAvatar
                title={t('user.unknownUser')}
                message={t('user.unknownUserDescription')}
                showTitle={showTitle}
                size={size}
            />
        );
    }

    const parts = userRef.split(':');
    const type = parts[0];

    switch (type) {
        case PrincipalType.User:
            return <UserAvatar userId={parts[1]} showTitle={showTitle} size={size} />;

        case PrincipalType.Group:
            return <GroupAvatar userId={parts[1]} showTitle={showTitle} size={size} />;

        case 'system':
            return <SystemAvatar showTitle={showTitle} size={size} />;

        case PrincipalType.ServiceAccount: {
            const id = parts.slice(1).join(':');
            const ServiceAvatar = hasServiceAccountRecord(id) ? FetchedServiceAccountAvatar : ServiceAccountAvatar;
            return <ServiceAvatar key={id} accountId={id} showTitle={showTitle} size={size} />;
        }

        case PrincipalType.Agent: {
            // Parse agent format: agent:accountId:projectId:timestamp[:on_behalf_type:on_behalf_id]
            // Handle legacy formats:
            // - agent:agent:accountId:projectId:timestamp (old bug)
            // - agent:accountId:projectId:timestamp (fixed, no on_behalf_of)
            // - agent:accountId:projectId:timestamp:user:userId (new format)

            let agentId: string;
            let onBehalfOfType: string | undefined;
            let onBehalfOfId: string | undefined;

            // Check for old buggy format with double "agent"
            if (parts[1] === 'agent') {
                // Old format: agent:agent:accountId:projectId:timestamp
                agentId = parts.slice(2, 5).join(':');
                // Check if there's on_behalf_of info (unlikely but handle it)
                onBehalfOfType = parts[5];
                onBehalfOfId = parts[6];
            } else {
                // New format: agent:accountId:projectId:timestamp[:type:id]
                agentId = parts.slice(1, 4).join(':');
                onBehalfOfType = parts[4];
                onBehalfOfId = parts[5];
            }

            return (
                <AgentAvatar
                    agentId={agentId}
                    onBehalfOfType={onBehalfOfType}
                    onBehalfOfId={onBehalfOfId}
                    showTitle={showTitle}
                    size={size}
                />
            );
        }

        case PrincipalType.Schedule: {
            // format: schedule:{scheduleID}:agent:{accountID}:{projectID}:{agentID}:user:{userId}

            const agentId = parts[2] === 'agent' ? parts.slice(3, 6).join(':') : 'unknown-agent';
            const onBehalfOfType = parts[6]; // e.g. "user"
            const onBehalfOfId = parts[7]; // e.g. userId

            return (
                <AgentAvatar
                    agentId={agentId}
                    onBehalfOfType={onBehalfOfType}
                    onBehalfOfId={onBehalfOfId}
                    showTitle={showTitle}
                    size={size}
                    isScheduleAgent={true}
                />
            );
        }

        case 'email': {
            // format: email:userEmail
            return <EmailAgentAvatar email={parts[1]} showTitle={showTitle} size={size} />;
        }

        case PrincipalType.ApiKey:
            return <ApiKeyAvatar keyId={parts[1]} size={size} showTitle={showTitle} />;

        case 'project':
            // Only the wildcard "project:*" is a valid synthetic principal (all project members).
            // Any other project:<...> shape falls through to the error default.
            if (parts[1] === '*') {
                return <ProjectMembersAvatar showTitle={showTitle} size={size} />;
            }
            break;

        default:
            return (
                <ErrorAvatar
                    title={t('user.unknownUser')}
                    error={t('user.invalidRefType', { type })}
                    showTitle={showTitle}
                    size={size}
                />
            );
    }
}

/** The name alone of a user, an API key, a service account or the agent of one of them, where an avatar does not fit. */
export function UserName({ userRef, isMe = false }: { userRef: string; isMe?: boolean }) {
    const { t } = useUITranslation();
    const parts = userRef.split(':');
    // `agent:<account>:<project>:<time>:<who it acts for>`
    const isForSomeone = parts[0] === PrincipalType.Agent && parts.length > 5;
    const [type, ...rest] = isForSomeone ? parts.slice(4) : parts;
    const toLabel = (name: string) => {
        if (isForSomeone) return t('user.agentFor', { name });
        return isMe ? t('user.me', { name }) : name;
    };
    switch (type) {
        case PrincipalType.User:
            return <FetchedUserName key={rest[0]} userId={rest[0]} toLabel={toLabel} />;
        case PrincipalType.ApiKey:
            return <FetchedApiKeyName key={rest[0]} keyId={rest[0]} toLabel={toLabel} />;
        case PrincipalType.ServiceAccount:
            if (hasServiceAccountRecord(rest[0])) {
                return <FetchedServiceAccountName key={rest[0]} id={rest[0]} toLabel={toLabel} />;
            }
            return toLabel(`${t('user.serviceAccount')} ${serviceAccountIdLabel(rest.join(':'))}`);
        case PrincipalType.Agent:
            return toLabel(`${t('user.serviceAccount')} ~${rest.join(':').slice(-6)}`);
        case 'system':
            return t('user.systemUser');
        case 'email':
            return t('user.agentFor', { name: rest[0] });
        default:
            return toLabel(t('user.unknownUser'));
    }
}

/** Apart from the names that need no request, which are also shown where there is no session. */
function FetchedUserName({ userId, toLabel }: { userId: string; toLabel: (name: string) => string }) {
    const { t } = useUITranslation();
    const { data, error } = useFetchUserInfo(userId);
    return toLabel(data?.name || data?.email || (error ? t('user.unknownUser') : '…'));
}

function FetchedApiKeyName({ keyId, toLabel }: { keyId: string; toLabel: (name: string) => string }) {
    const { t } = useUITranslation();
    const { data, error } = useFetchApiKeyInfo(keyId);
    return toLabel(data?.name || (error ? t('user.unknownUser') : '…'));
}

function FetchedServiceAccountName({ id, toLabel }: { id: string; toLabel: (name: string) => string }) {
    const { t } = useUITranslation();
    const { data } = useFetchServiceAccountInfo(id);
    return toLabel(data?.name ?? `${t('user.serviceAccount')} ~${id.slice(-6)}`);
}

interface UnknownAvatarProps extends InfoProps {
    title: string;
    message: ReactNode;
    color?: string;
}
function UnknownAvatar({ title, message, color, size = 'md', showTitle = false }: UnknownAvatarProps) {
    return (
        <UserPopoverPanel title={title} description={message}>
            <div className="flex flex-row items-center gap-2">
                <Avatar color={color} size={size} />
                {showTitle && <div className="text-sm font-semibold">{title}</div>}
            </div>
        </UserPopoverPanel>
    );
}

interface GroupAvatarProps extends InfoProps {
    userId: string;
}
function GroupAvatar({ userId, showTitle = false, size = 'md' }: GroupAvatarProps) {
    const { t } = useUITranslation();
    const { data: group, error } = useFetchGroupInfo(userId);

    if (error) {
        if (isNotFoundError(error)) {
            return <MissingPrincipalAvatar showTitle={showTitle} size={size} color="bg-info text-info" />;
        }
        return <ErrorAvatar title={t('user.failedToFetchGroup')} error={error} showTitle={showTitle} size={size} />;
    }

    if (!group) {
        return <AvatarPlaceholder />;
    }

    const description = (
        <div className="space-y-1">
            {group.description && <div>{group.description}</div>}
            <div className="break-all">{t('user.groupId', { id: group.id })}</div>
            {group.tags && group.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                    {group.tags.map((tag) => (
                        <span key={tag} className="rounded-sm border border-current px-1.5">
                            {tag}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );

    return (
        <UserPopoverPanel title={group.name || t('user.unnamedGroup')} description={description}>
            <div className="flex flex-row items-center gap-2">
                <Users className="size-6 text-info" size={size} />
                {showTitle && <div className="text-sm font-semibold">{group.name || t('user.unnamedGroup')}</div>}
            </div>
        </UserPopoverPanel>
    );
}

interface UserAvatarProps extends InfoProps {
    userId: string;
}
function UserAvatar({ userId, showTitle = false, size = 'md' }: UserAvatarProps) {
    const { t } = useUITranslation();
    const { data: user, error } = useFetchUserInfo(userId);

    if (error) {
        if (isNotFoundError(error)) {
            return <MissingPrincipalAvatar showTitle={showTitle} size={size} color="bg-info text-info" />;
        }
        return <ErrorAvatar title={t('user.failedToFetchUser')} error={error} showTitle={showTitle} size={size} />;
    }

    if (!user) {
        return <AvatarPlaceholder />;
    }

    const description = <div className="break-all">{user.email}</div>;

    return (
        <UserPopoverPanel
            title={user.name || user.email || user.username || t('user.unknown')}
            description={description}
        >
            <div className="flex flex-row items-center gap-2">
                <Avatar src={user.picture} name={user.name} color="bg-info" size={size} />
                {showTitle && (
                    <div className="text-sm font-semibold">
                        {user.name || user.email || user.username || t('user.unknown')}
                    </div>
                )}
            </div>
        </UserPopoverPanel>
    );
}

interface ApiKeyAvatarProps extends InfoProps {
    keyId: string;
}
export function ApiKeyAvatar({ keyId, showTitle = false, size = 'md' }: ApiKeyAvatarProps) {
    const { t } = useUITranslation();
    const { data, error } = useFetchApiKeyInfo(keyId);

    if (error) {
        if (isNotFoundError(error)) {
            return <MissingPrincipalAvatar showTitle={showTitle} size={size} color="bg-done text-done" />;
        }
        return <ErrorAvatar title={t('user.failedToFetchApiKey')} error={error} showTitle={showTitle} size={size} />;
    }

    if (!data) {
        return <AvatarPlaceholder />;
    }

    const title = t('user.privateKey');
    const avatar = <Avatar name="PK" color="bg-done text-done" size={size} />;
    const description = (
        <Table className="w-full table-fixed">
            <tr>
                <td className="font-semibold w-20">{t('user.key')}</td>
                <td className="truncate max-w-0">{data?.name}</td>
            </tr>
            <tr>
                <td className="font-semibold w-20">{t('user.account')}</td>
                <td className="truncate max-w-0">{data?.account}</td>
            </tr>
            <tr>
                <td className="font-semibold w-20">{t('user.project')}</td>
                <td className="truncate max-w-0">{data?.project.name}</td>
            </tr>
        </Table>
    );

    return (
        <UserPopoverPanel title={title} description={description}>
            <div className="flex flex-row items-center gap-2">
                {avatar}
                {showTitle && (
                    <div className="text-sm font-semibold">
                        {data?.name || data?.account || data?.project.name || t('user.unknown')}
                    </div>
                )}
            </div>
        </UserPopoverPanel>
    );
}

interface UserPopoverPanelProps {
    title: string;
    description: ReactNode;
    children: React.ReactNode;
}
/**
 * Who the avatar stands for, in a tooltip on hover and keyboard focus: the name, then the details in smaller type.
 * Long ids wrap inside it (`break-all` on them) rather than running out of it.
 */
function UserPopoverPanel({ title, description, children }: UserPopoverPanelProps) {
    return (
        <VTooltip
            placement="right"
            description={
                <div className="flex flex-col gap-0.5 py-0.5">
                    <div className="text-sm leading-5 font-semibold">{title}</div>
                    <div className="text-[11px] leading-4">{description}</div>
                </div>
            }
        >
            {/* Inside the tooltip's own trigger, a button (keyboard focus): phrasing content only. */}
            <span className="flex items-center">{children}</span>
        </VTooltip>
    );
}
