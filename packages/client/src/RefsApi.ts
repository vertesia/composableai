import { ApiTopic, type ClientBase } from '@vertesia/api-fetch-client';
import { type ResolvableRef, ResolvableRefType, type ResourceRef } from '@vertesia/common';

export class RefsApi extends ApiTopic {
    constructor(parent: ClientBase) {
        super(parent, '/api/v1/refs');
    }

    resolve(refs: ResolvableRef[]): Promise<ResourceRef[]> {
        return this.post('/resolve', { payload: { refs } });
    }

    /**
     * The names of the users behind these principal refs, keyed by ref (`user:<id>`). Refs that do not name a user,
     * and users the caller cannot resolve, are left out, so the caller shows the ref instead. A failure is ignored for
     * the same reason: a ref still says who it was.
     */
    async userNames(refs: Iterable<string | undefined>): Promise<Map<string, string>> {
        const userIds = new Set<string>();
        for (const ref of refs) {
            if (ref?.startsWith('user:')) userIds.add(ref.slice('user:'.length));
        }
        if (userIds.size === 0) return new Map();
        try {
            const resolved = await this.resolve([...userIds].map((id) => ({ type: ResolvableRefType.user, id })));
            return new Map(resolved.filter((ref) => ref.name).map((ref) => [`user:${ref.id}`, ref.name]));
        } catch {
            return new Map();
        }
    }
}
