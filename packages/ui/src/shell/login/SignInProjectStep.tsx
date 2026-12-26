import type { ProjectSelection, SelectableAccount, SelectableProject } from '@vertesia/common';
import { FormItem, SelectBox } from '@vertesia/ui/core';
import { Env } from '@vertesia/ui/env';
import { useUITranslation } from '@vertesia/ui/i18n';
import type { ProjectChoice } from '@vertesia/ui/session';
import { useEffect, useRef, useState } from 'react';
import {
    SignInAccountRow,
    SignInInitialsBadge,
    SignInStepButton,
    SignInStepHeader,
    SignInStepLayout,
} from './SignInPrimitives';
import type { SignInRecoveryIdentity } from './SignInRecoveryStep';
import { emailInitial, firstNameFromEmail } from './signInUtils';

interface SignInProjectStepProps {
    selection: ProjectSelection;
    /** The account the user asked for, which starts selected. */
    requestedAccountId?: string;
    /** What was unavailable, when something was requested. */
    requestedScope?: 'account' | 'project';
    identity?: SignInRecoveryIdentity;
    onChoose: (choice: ProjectChoice) => void;
    onUseDifferentAccount: () => void;
}

function onlyOne<T>(items: T[] | undefined): T | undefined {
    return items?.length === 1 ? items[0] : undefined;
}

/** Asks the signed-in user which project to open, when none can be opened without choosing for them. */
export default function SignInProjectStep({
    selection,
    requestedAccountId,
    requestedScope,
    identity,
    onChoose,
    onUseDifferentAccount,
}: SignInProjectStepProps) {
    const { t } = useUITranslation();
    const { reason, accounts } = selection;
    const fieldsRef = useRef<HTMLDivElement>(null);
    // Only what leaves no choice is selected for the user, or what they asked for themselves: never a first project.
    const [account, setAccount] = useState<SelectableAccount | undefined>(
        () => accounts.find(({ id }) => id === requestedAccountId) ?? onlyOne(accounts),
    );
    const [project, setProject] = useState<SelectableProject | undefined>(() => onlyOne(account?.projects));
    const [submitting, setSubmitting] = useState(false);
    const withoutProject = account?.projects.length === 0;
    const accountCount = accounts.length;
    const projectCount = accounts.reduce((count, { projects }) => count + projects.length, 0);

    useEffect(() => {
        Env.logger.info('Project picker shown', {
            vertesia: {
                event: 'project_picker_shown',
                reason,
                account_count: accountCount,
                project_count: projectCount,
            },
        });
    }, [reason, accountCount, projectCount]);

    useEffect(() => {
        // The sign-in form this replaces held the focus.
        fieldsRef.current?.querySelector('button')?.focus();
    }, []);

    const selectAccount = (next: SelectableAccount) => {
        setAccount(next);
        setProject(onlyOne(next.projects));
    };

    const submit = () => {
        if (submitting || !account) return;
        setSubmitting(true);
        onChoose({ accountId: account.id, projectId: project?.id });
    };

    const unavailable = reason === 'requested_unavailable';
    const accountUnavailable = unavailable && requestedScope === 'account';
    // No account has a project, so there is only an account to choose.
    const accountsOnly = projectCount === 0;
    let eyebrow = t('auth.chooseProject.eyebrow');
    let title = t('auth.chooseProject.title');
    let body = t('auth.chooseProject.body');
    if (accountsOnly && !unavailable) {
        eyebrow = t('auth.chooseAccount.eyebrow');
        title = t('auth.chooseAccount.title');
        body = t('auth.chooseAccount.body');
    } else if (accountUnavailable) {
        title = t('auth.recovery.scopeAccount.title');
        body = t('auth.chooseProject.accountUnavailable');
    } else if (unavailable) {
        title = t('auth.recovery.scopeProject.title');
        body = t('auth.chooseProject.projectUnavailable');
    }

    return (
        <SignInStepLayout>
            <div role={unavailable ? 'alert' : undefined}>
                <SignInStepHeader eyebrow={eyebrow} title={title} body={body} />
            </div>

            {identity && (
                <SignInAccountRow
                    badge={<SignInInitialsBadge initials={emailInitial(identity.email)} />}
                    title={identity.name || firstNameFromEmail(identity.email)}
                    subtitle={identity.email}
                    actionLabel={t('auth.returning.notYou')}
                    onAction={onUseDifferentAccount}
                />
            )}

            <div ref={fieldsRef} className="flex flex-col gap-4 text-sm">
                <FormItem label={t('auth.chooseProject.account')}>
                    <SelectBox
                        by="id"
                        // The name says the value too, which a screen reader would not read from a label alone.
                        aria-label={`${t('auth.chooseProject.account')}: ${account?.name ?? t('auth.chooseProject.selectAccount')}`}
                        disabled={submitting}
                        options={accounts}
                        optionLabel={(option) => option.name}
                        placeholder={t('auth.chooseProject.selectAccount')}
                        value={account}
                        onChange={selectAccount}
                    />
                </FormItem>
                {!accountsOnly && (
                    <FormItem label={t('auth.chooseProject.project')}>
                        <SelectBox
                            by="id"
                            aria-label={`${t('auth.chooseProject.project')}: ${project?.name ?? t('auth.chooseProject.selectProject')}`}
                            disabled={submitting || !account?.projects.length}
                            options={account?.projects ?? []}
                            optionLabel={(option) => option.name}
                            placeholder={t('auth.chooseProject.selectProject')}
                            value={project}
                            onChange={setProject}
                        />
                    </FormItem>
                )}
            </div>

            <SignInStepButton disabled={submitting || !account || (!project && !withoutProject)} onClick={submit}>
                {withoutProject ? t('auth.chooseProject.withoutProject') : t('auth.continue')}
            </SignInStepButton>

            {!identity && (
                <SignInStepButton variant="ghost" disabled={submitting} onClick={onUseDifferentAccount}>
                    {t('auth.recovery.useDifferentAccount')}
                </SignInStepButton>
            )}
        </SignInStepLayout>
    );
}
