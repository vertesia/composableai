import type { ObjectsActionParams, ObjectsActionSpec } from './ObjectsActionSpec';

export type ObjectsActionCallback = (params: ObjectsActionParams) => Promise<unknown>;

export class ObjectsActionContext {
    allActions: ObjectsActionSpec[] = [];
    callbacks: Record<string, ObjectsActionCallback> = {};

    constructor(public params: Omit<ObjectsActionParams, 'action'>) {}

    get actions(): ObjectsActionSpec[] {
        const isInCollection = !!this.params.selection?.collectionId;

        if (isInCollection) {
            return this.allActions.filter((action) => action.id !== 'addToCollection' && action.id !== 'delete');
        } else {
            return this.allActions.filter(
                (action) => action.id !== 'removeFromCollection' && action.id !== 'deleteFromCollections',
            );
        }
    }

    registerCallback(name: string, cb: (params: ObjectsActionParams) => Promise<unknown>) {
        this.callbacks[name] = cb;
        return () => {
            delete this.callbacks[name];
        };
    }

    unregisterCallback(name: string) {
        delete this.callbacks[name];
    }

    findAction(actionId: string) {
        return this.allActions.find((a) => a.id === actionId);
    }

    /** Runs an action; `anchor` is the element that ran it, for an action opening a list under it. */
    async run(actionId: string, options: { anchor?: HTMLElement } = {}): Promise<unknown> {
        const action = this.findAction(actionId);
        if (!action) {
            throw new Error(`Action ${actionId} not found`);
        }
        const params = { ...this.params, action, anchor: options.anchor };
        const cb = this.callbacks[actionId];
        if (cb) {
            return cb(params);
        } else {
            throw new Error('No action callback set');
        }
    }
}
