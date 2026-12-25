import { createContext, useContext } from 'react';
import type { SkillWidgetIsolationPolicy } from './skillWidgetSources';

/**
 * The application's policy for remote skill widgets. `pending` means that the policy is not known yet: remote
 * widgets are not rendered until it is, because a module imported into the page cannot be taken back.
 */
export type HostSkillWidgetIsolation = SkillWidgetIsolationPolicy | 'pending';

const SkillWidgetIsolationContext = createContext<HostSkillWidgetIsolation>('descriptor');

/**
 * Sets the policy for every chat below it, including chats that shared components mount themselves, so the
 * application does not have to pass `widgetIsolation` to each one.
 */
export const SkillWidgetIsolationProvider = SkillWidgetIsolationContext.Provider;

/**
 * The policy in force for one chat. The stricter side wins: a chat can ask for the sandbox on its own, but it
 * cannot opt out of the sandbox the application requires.
 */
export function useSkillWidgetIsolation(chatPolicy?: SkillWidgetIsolationPolicy): HostSkillWidgetIsolation {
    const hostPolicy = useContext(SkillWidgetIsolationContext);
    return chatPolicy === 'sandbox' ? 'sandbox' : hostPolicy;
}
