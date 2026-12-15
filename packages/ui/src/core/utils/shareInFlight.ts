const inFlightPerOwner = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * Shares one request between callers that ask for the same thing at the same time.
 *
 * A second call with the same `owner` and `key` while the first request is in flight gets that request's promise
 * instead of sending another one. The entry is removed when the request settles, so a later call always fetches
 * fresh data: this merges simultaneous requests, it does not cache. Scope `owner` to whatever a result must not
 * leak across, such as the API client of one session.
 */
export function shareInFlight<T>(owner: object, key: string, fetcher: () => Promise<T>): Promise<T> {
    let inFlight = inFlightPerOwner.get(owner);
    if (!inFlight) {
        inFlight = new Map();
        inFlightPerOwner.set(owner, inFlight);
    }
    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending !== undefined) return pending;
    const requests = inFlight;
    const request = fetcher().finally(() => {
        if (requests.get(key) === request) requests.delete(key);
    });
    requests.set(key, request);
    return request;
}
