import type { ContentObjectItem } from '@vertesia/common';
import { createContext, useContext } from 'react';

export interface ObjectOrigins {
    /** The project the list belongs to; an object from another one comes from a project sharing with it. */
    currentProjectId?: string;
    /** Names of the projects sharing with this one, by id (for "Shared from …"). */
    projectNames: Record<string, string>;
}

/** Provided by a list that can show objects of other projects (a shared search scope). */
export const ObjectOriginContext = createContext<ObjectOrigins>({ projectNames: {} });

/** The project a search hit comes from, when the search spans several projects. */
export function objectProjectId(object: ContentObjectItem): string | undefined {
    const projectId = (object as { projectId?: unknown }).projectId;
    return typeof projectId === 'string' ? projectId : undefined;
}

/** Whether an object belongs to another project than the list's: then it is read-only from here. */
export function isForeignObject(object: ContentObjectItem, origins: ObjectOrigins): boolean {
    const projectId = objectProjectId(object);
    return !!projectId && !!origins.currentProjectId && projectId !== origins.currentProjectId;
}

/** Where an object comes from: `foreign` when another project shares it, with that project's name. */
export function useObjectOrigin(object: ContentObjectItem): { foreign: boolean; projectName?: string } {
    const origins = useContext(ObjectOriginContext);
    const foreign = isForeignObject(object, origins);
    const projectId = objectProjectId(object);
    return { foreign, projectName: foreign && projectId ? origins.projectNames[projectId] : undefined };
}

export function useObjectOrigins(): ObjectOrigins {
    return useContext(ObjectOriginContext);
}
