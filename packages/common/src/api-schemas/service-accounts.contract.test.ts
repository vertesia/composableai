import { describe, expect, it } from 'vitest';
import { validateApiRequest } from '../api-contract/index.js';

const account = { name: 'Run monitor', project_ids: ['012345678901234567890123'], access: 'run_operator' };
const connection = {
    name: 'Entra',
    enabled: true,
    issuer: 'https://identity.example.com',
    allowed_audiences: ['client'],
    allowed_algorithms: ['RS256'],
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    external_id_claim: 'oid',
    subject: 'service-principal',
    max_token_ttl_seconds: 300,
};
const accepted = (component: Parameters<typeof validateApiRequest>[0], value: unknown) =>
    validateApiRequest(component, value).valid;

describe('service account contracts', () => {
    it('takes one of the known accesses, and nothing that the record decides', () => {
        expect(accepted('CreateServiceAccountPayload', account)).toBe(true);
        expect(accepted('CreateServiceAccountPayload', { ...account, access: 'manager' })).toBe(true);
        expect(accepted('CreateServiceAccountPayload', { ...account, access: 'admin' })).toBe(false);
        expect(accepted('CreateServiceAccountPayload', { ...account, permissions: [] })).toBe(false);
        expect(accepted('CreateServiceAccountPayload', { ...account, status: 'deleted' })).toBe(false);
        expect(accepted('UpdateServiceAccountPayload', { ...account, status: 'deleted' })).toBe(false);
        expect(accepted('UpdateServiceAccountPayload', { ...account, status: 'disabled' })).toBe(true);
    });

    it.each([
        ['allowed_project_ids', []],
        ['all_projects', true],
        ['allowed_scopes', ['content:read']],
        ['allowed_client_ids', ['client']],
        ['app_name', 'app'],
    ])('refuses %s on a connection: the access is on the service account', (field, value) => {
        expect(accepted('CreateServiceAccountConnectionPayload', connection)).toBe(true);
        expect(accepted('CreateServiceAccountConnectionPayload', { ...connection, [field]: value })).toBe(false);
    });

    it('fixes the issuer, the claim and the subject of a connection at its creation', () => {
        const { issuer, external_id_claim, subject, ...settings } = connection;
        expect(accepted('UpdateServiceAccountConnectionPayload', settings)).toBe(true);
        for (const fixed of [{ issuer }, { external_id_claim }, { subject }]) {
            expect(accepted('UpdateServiceAccountConnectionPayload', { ...settings, ...fixed })).toBe(false);
        }
    });
});
