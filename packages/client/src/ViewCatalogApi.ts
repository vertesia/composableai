import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type { InCodeViewDefinition, ViewCatalogQuery } from '@vertesia/common';

/** The Views defined in code: built into the platform (`sys:` ids) or contributed by apps. */
export class ViewCatalogApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/views/catalog');
    }

    /** List the built-in Views, which the platform defines in code. */
    listSystem(query: ViewCatalogQuery = {}): Promise<InCodeViewDefinition[]> {
        return this.get('/system', { query });
    }

    /**
     * List the Views an app defines in code. The app is asked for them, so this can be slow. Their ids have the form
     * `app:<app-name>:<id>`.
     */
    listApp(appName: string, query: ViewCatalogQuery = {}): Promise<InCodeViewDefinition[]> {
        return this.get(`/apps/${encodeURIComponent(appName)}`, { query });
    }

    /** Retrieve a View defined in code by its id, such as `sys:ContentLibrary` or `app:crm:pipeline`. */
    resolve(id: string): Promise<InCodeViewDefinition> {
        return this.get(`/resolve/${encodeURIComponent(id)}`);
    }
}
