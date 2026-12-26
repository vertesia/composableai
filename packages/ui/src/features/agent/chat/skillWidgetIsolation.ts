import { createContext, useContext } from 'react';
import type { SkillWidgetIsolationPolicy } from './skillWidgetSources';

/**
 * The application's policy for remote skill widgets. `pending` means that the policy is not known yet: until it is,
 * remote widgets render only in the chats that ask for the sandbox themselves, because a module imported into the
 * page cannot be taken back.
 */
export type HostSkillWidgetIsolation = SkillWidgetIsolationPolicy | 'pending';

/**
 * Exported for an application that mounts a chat in another React root, such as a shadow DOM: a context does not
 * cross roots, and without it the chat falls back to `descriptor`. Read the value here and provide it in that root.
 */
export const SkillWidgetIsolationContext = createContext<HostSkillWidgetIsolation>('descriptor');

/**
 * Sets the policy for every chat below it, including chats that shared components mount themselves, so the
 * application does not have to pass `widgetIsolation` to each one. A provider nested in another one replaces its value.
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
