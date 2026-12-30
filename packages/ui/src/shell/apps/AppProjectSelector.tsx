import type { ProjectRef, RequireAtLeastOne } from '@vertesia/common';
import { errorMessage, SelectBox, useFetch } from '@vertesia/ui/core';
import { useUITranslation } from '@vertesia/ui/i18n';
import { rememberScopeSelection, useUserSession } from '@vertesia/ui/session';

interface AppProjectSelectorProps {
    app: RequireAtLeastOne<{ id?: string; name?: string }, 'id' | 'name'>;
    // biome-ignore lint/suspicious/noConfusingVoidType: void in union is intentional — handlers return boolean (true delegates to default) or nothing
    onChange?: (value: ProjectRef) => void | boolean;
    placeholder?: string;
}

/**
 * Picks the project an app runs in. The selection always shows the session's project: picking
 * another one loads the page in it (unless `onChange` handles the switch itself), so the view
 * never renders one project's data under another project's name.
 */
export function AppProjectSelector({ app, onChange, placeholder }: AppProjectSelectorProps) {
    const { t } = useUITranslation();
    const { client, project } = useUserSession();
    const { data: projects, error } = useFetch(() => {
        return client.apps.getAppInstallationProjects(app);
    }, [app.id, app.name]);

    const _onChange = (selected: ProjectRef) => {
        if (selected.id === project?.id) {
            return;
        }
        // A handler returning true also runs the default switch.
        if (onChange && !onChange(selected)) {
            return;
        }
        rememberScopeSelection(selected.account, selected.id);
        // Explicit URL scope, so the pick also overrides configured workspace defaults on the next load.
        const url = new URL(location.href);
        url.searchParams.set('a', selected.account);
        url.searchParams.set('p', selected.id);
        location.assign(url.toString());
    };

    if (error) {
        return (
            <span className="text-destructive">{t('shell.fetchProjectsFailed', { message: errorMessage(error) })}</span>
        );
    }
    return (
        <SelectBox
            by="id"
            value={projects?.find((p) => p.id === project?.id)}
            options={projects || []}
            optionLabel={(option) => option.name}
            placeholder={placeholder ?? t('shell.selectProject')}
            onChange={_onChange}
        />
    );
}
