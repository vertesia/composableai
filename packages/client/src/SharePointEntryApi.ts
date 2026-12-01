import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import type {
    SharePointEntryLibraryStatus,
    SharePointLibraryContext,
    SharePointLibraryQuickSearchPayload,
    SharePointLibraryQuickSearchResponse,
    SharePointRegion,
} from '@vertesia/common';

export default class SharePointEntryApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/sharepoint-entry');
    }

    /** Discover the caller's assigned region with a delegated Microsoft Entra access token. */
    discoverRegion(entraAccessToken: string): Promise<SharePointRegion> {
        return this.get('/region', { headers: { authorization: `Bearer ${entraAccessToken}` } });
    }

    /** Read live sync, discovered types, and trial status for the caller's library. */
    getLibraryStatus(
        entraAccessToken: string,
        context: SharePointLibraryContext,
    ): Promise<SharePointEntryLibraryStatus> {
        return this.get('/library-status', {
            query: context,
            headers: { authorization: `Bearer ${entraAccessToken}` },
        });
    }

    /** Search indexed documents in the caller's trial or connected library. */
    quickSearchLibrary(
        entraAccessToken: string,
        payload: SharePointLibraryQuickSearchPayload,
    ): Promise<SharePointLibraryQuickSearchResponse> {
        return this.post('/library-search', {
            payload,
            headers: { authorization: `Bearer ${entraAccessToken}` },
        });
    }
}
