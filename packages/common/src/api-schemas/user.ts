import { z } from 'zod';
import type * as Wire from '../wire-types.generated.js';
import { OBJECT_ID_PATTERN } from './schema-primitives.js';

/**
 * Runtime API schemas for the IAM user endpoints.
 *
 * `User` is served from a Mongoose
 * document, so the published schema and the stored document are genuinely different shapes and the
 * server maps between them explicitly. What is declared here is the WIRE contract only.
 */

/**
 * The full principal context resolved at token-issue time — every field a rule can reference through
 * `$principal.*`: the principal `kind`, its `id`, and the merged BLP attributes. This is the single
 * source of truth the token server mirrors into the JWT, the shared `buildPrincipalContext`
 * produces, and the UI condition editor offers. `kind` and `id` are first-class members here, not
 * identity-only metadata: they are resolvable in ResourceSet/PrincipalSet conditions, so hiding them
 * (as an earlier split of this schema did) under-declared what the server actually matches against.
 *
 * Not hoisted: no `id` in `.meta()`, so the adapter inlines it into `PrincipalIdentity` instead of
 * emitting an `AbacPrincipalContext` component and a `$ref` the document has never published. It
 * still exists as a schema in its own right because it is a public type composed into
 * `PrincipalIdentitySchema` — composing is what keeps the shared fields from becoming a hand-written
 * twin of the schema that publishes them.
 */
export const AbacPrincipalContextSchema = z.object({
    kind: z.enum(['user', 'apikey']),
    id: z.string(),
    clearance: z.number(),
    compartments: z.array(z.string()),
    email: z.string().optional(),
    tags: z.array(z.string()),
    properties: z.record(z.string(), z.unknown()),
});

/**
 * Response shape of the `/iam/users/identity` endpoint. Extends {@link AbacPrincipalContextSchema}
 * adding nothing today: the two are kept as distinct names so identity-only fields — ones that must
 * NOT become resolvable as `$principal.*` — can be added here later without widening the ABAC
 * surface. Invariant: the ABAC principal context is always a subset of the identity. At this
 * endpoint `kind` is always `user`.
 */
export const PrincipalIdentitySchema = AbacPrincipalContextSchema.extend({}).meta({
    id: 'PrincipalIdentity',
    description:
        "Response shape of the `/iam/users/identity` endpoint: the current principal's full ABAC " +
        'context — its `kind` (always `user` here), `id`, and the merged BLP attributes a rule can ' +
        'reference through `$principal.*`.',
});

/**
 * The user as it crosses the wire.
 *
 * `created_at` and `updated_at` are DECLARED here but were absent from the published component,
 * while the endpoint has always shipped them: the Mongoose model sets `timestamps`, and the handler
 * serialized the whole document. The published `User` was closed, so every response the endpoint
 * has ever sent violated its own schema. Declaring the two fields corrects the document to describe
 * what actually ships; removing them from the response instead would have been a silent breaking
 * change for anyone already reading them.
 */
export const UserSchema = z
    .object({
        id: z.string(),
        externalId: z.string().optional(),
        email: z.string(),
        name: z.string(),
        username: z.string().optional(),
        picture: z.string().optional(),
        language: z.string().optional(),
        phone: z.string().optional(),
        sign_in_provider: z.string().optional(),
        last_selected_account: z.string().optional(),
        source: z.enum(['firebase', 'scim']).optional(),
        updated_by: z.string().optional(),
        properties: z
            .record(z.string(), z.unknown())
            .optional()
            .meta({ description: 'Custom properties for dynamic permission matching' }),
        clearance: z.number().optional().meta({
            description: 'BLP clearance level — determines max document sensitivity the user can access',
        }),
        compartments: z.array(z.string()).optional().meta({
            description: 'Compartments the user belongs to — restricts access to documents in matching compartments',
        }),
        annotations: z
            .array(z.string())
            .optional()
            .meta({ description: 'Free-form user metadata - restricted to internal use' }),
        // `format: 'date-time'` and not a bare string: the description claims ISO 8601, and AJV
        // (with ajv-formats) enforces the claim rather than leaving it as documentation. Matches
        // how Account publishes its timestamps.
        created_at: z.string().meta({ format: 'date-time', description: 'ISO 8601 creation timestamp.' }),
        updated_at: z.string().meta({ format: 'date-time', description: 'ISO 8601 timestamp of the last update.' }),
    })
    .meta({ id: 'User' });

/**
 * The account members listing, published as its own component because the document already carries
 * `UserArray` — an array named at the top level rather than inlined at the use site.
 *
 * Naming the array keeps its item contract reusable and runtime-enforced as one unit.
 */
export const UserArraySchema = z.array(UserSchema).meta({ id: 'UserArray' });

/**
 * The compact user shape embedded in other resources' responses — currently the group members
 * listing, which populates a user document down to these four fields.
 *
 * A `.pick()` of {@link UserSchema}, not a parallel object: `UserRef` IS a projection of `User`, so
 * the field definitions, their requiredness and any constraints come from one declaration. A hand
 * written copy would be a twin that drifts the first time a field on `User` changes. `.pick()` does
 * not carry the `id: 'User'` metadata across, so this still publishes as its own component rather
 * than a second `$ref` to `User`.
 *
 * `email` is therefore required here for the same reason it is on `User`, even though the Mongoose
 * model marks it optional. That is not an oversight to fix by loosening the schema: the component
 * has always said required, and the server maps a missing email to `''` rather than publishing a
 * response that violates it.
 *
 * Note this is the WIRE projection. `UserRefPopulate` is the Mongoose one that feeds it, and stays
 * written out: it names database fields and carries persistence concerns this schema has no view of.
 */
export const UserRefSchema = UserSchema.pick({
    id: true,
    name: true,
    email: true,
    picture: true,
}).meta({ id: 'UserRef' });

export const UserRefArraySchema = z.array(UserRefSchema).meta({ id: 'UserRefArray' });

/**
 * The writable subset of a user, picked from {@link UserSchema} rather than restated.
 *
 * Every field here means exactly what it means on `User` — same type, same constraints — so it comes
 * from one declaration; `.partial()` then relaxes requiredness, which is the only thing a PUT payload
 * genuinely changes about them. The fields NOT picked are the point of the whitelist: `email`,
 * `externalId`, `sign_in_provider`, `source`, `annotations` and the timestamps are set by the
 * identity provider or the server, and a picked schema makes that list impossible to widen by
 * accident.
 *
 * Picking also carries the field descriptions across, so `properties`, `clearance` and `compartments`
 * are now documented on the payload as they always were on `User`. That is additive documentation,
 * not a contract change — the constraints are byte-identical. Use `.pick()` only where the request
 * semantics really do match the response: a field that accepts `null` to clear a value, coerces, or
 * carries a request-only constraint has to be overridden explicitly instead.
 */
export const UpdateUserPayloadSchema = UserSchema.pick({
    name: true,
    username: true,
    picture: true,
    language: true,
    phone: true,
    last_selected_account: true,
    properties: true,
    clearance: true,
    compartments: true,
})
    .partial()
    .meta({ id: 'UpdateUserPayload' });

const federationExternalIdSchema = z.string().max(1024).regex(/\S/);

/** A user holds one identity per connection; an account has few connections. */
const MAX_CREATE_FEDERATION_IDENTITIES = 16;

export const IamFederationIdentitySchema = z
    .strictObject({
        connection_id: z.string().regex(OBJECT_ID_PATTERN).meta({
            description: 'ID of an OIDC federation connection in the current account.',
        }),
        external_id: federationExternalIdSchema.meta({
            description:
                "Exact, case-sensitive value of the connection's claim in the signed IDP token, up to 1024 UTF-16 code units.",
        }),
    })
    .meta({ id: 'IamFederationIdentity', description: 'A connection-scoped identity for an IAM-provisioned user.' });

export const BindIamUserFederationIdentityPayloadSchema = IamFederationIdentitySchema.extend({
    previous_external_id: federationExternalIdSchema.optional().meta({
        description: 'Exact current value when correcting a binding. Requires an organization administrator session.',
    }),
}).meta({
    id: 'BindIamUserFederationIdentityPayload',
    description: 'Binds an IAM federation identity or corrects it when the previous value still matches.',
});

/**
 * The request to add a user to the current account without an invitation email and without a SCIM
 * directory: the record is created as a SCIM-provisioned one would be, and joins the account as a
 * `member`. Project roles are granted separately, through ACEs, or with `project_role` where enabled.
 *
 * `username` and `externalId` stay with SCIM. Federation uses a separate connection-scoped identity.
 * Authorization attributes are picked from {@link UserSchema} so they mean the same as on `User`.
 */
export const CreateUserPayloadSchema = UserSchema.pick({
    name: true,
    language: true,
    phone: true,
    properties: true,
    clearance: true,
    compartments: true,
})
    .partial()
    .extend({
        // `format: 'email'` rather than `z.email()`: the latter also publishes Zod's own address
        // regex as a `pattern`, which every generated client would then enforce on its own terms.
        email: z.string().meta({
            format: 'email',
            description:
                'The address the user signs in with. Matched case-insensitively against existing users, so ' +
                'repeating a request returns the same user.',
        }),
        // The server refuses an ID that is not an ObjectId with a 400.
        groups: z
            .array(z.string().regex(OBJECT_ID_PATTERN))
            .optional()
            .meta({ description: 'IDs of groups of the current account to add the user to.' }),
        // The server refuses two identities for the same connection with a 400: a user holds one
        // binding per connection, and JSON Schema cannot express uniqueness on one property.
        federation_identities: z
            .array(IamFederationIdentitySchema)
            .min(1)
            .max(MAX_CREATE_FEDERATION_IDENTITIES)
            .optional()
            .meta({
                description:
                    'Federation identities to bind when the user is created, at most one per connection. ' +
                    'Repeating the request with identities already bound to the user returns the user.',
            }),
        project_role: z
            .string()
            .min(1)
            .optional()
            .meta({
                description:
                    "Role to give the user on the token's project, a built-in role or a custom role (`c:<name>`), in the " +
                    'same request. Available only in regions that enable it. Needs `project:admin` on that project, and ' +
                    'the role cannot hold a permission the caller lacks. `groups` and authorization attributes are then ' +
                    'refused, an existing user must already be a permanent member of the account, and a different ' +
                    'role the user already has on the project is not replaced.',
            }),
    })
    .meta({
        id: 'CreateUserPayload',
        description:
            'Adds a user to the current account. When no user has this address, the user is created and can ' +
            "sign in through the account's identity providers. When one exists, it is added to the account " +
            'and its profile is left unchanged. Authorization attributes (`properties`, `clearance`, ' +
            '`compartments`) apply to every account the user belongs to, so they are refused for a user ' +
            'who also belongs to another account: assign groups instead.',
    });

/**
 * Shared by eight studio delete endpoints.
 *
 * The byte-identity guard in the generator does not make it safe to leave the others behind: the
 * public `DeleteByIdResult` is now an alias inferred from this schema, so the TypeScript derivation
 * the other slots relied on changes the moment this one does, and the generator refuses to publish
 * a canonical and a derived component under a single name. Any future shared type has to move as a
 * unit for the same reason.
 */
export const DeleteByIdResultSchema = z.object({ id: z.string() }).meta({ id: 'DeleteByIdResult' });

/**
 * The signup request contract, shared between the sign-in UI and `POST /auth/signup`.
 *
 * `accountType` and `maturity` stay `z.string()`. The UI sends `personal | company` for the first and
 * a maturity catalog of its own for the second, and neither is drawn from the persisted `AccountType`
 * enum — so narrowing them here would not be recording what the endpoint accepts, it would be
 * changing it, and that is a deliberate contract change rather than part of a conversion.
 *
 * `companySize` is a number: the form sends a headcount, not a bucket label.
 */
export const SignupDataSchema = z
    .strictObject({
        accountType: z.string(),
        companyName: z.string().optional(),
        companySize: z.number().optional(),
        companyWebsite: z.string().optional(),
        maturity: z.string().optional(),
    })
    .meta({ id: 'SignupData' });

export const SignupPayloadSchema = z
    .strictObject({
        firebaseToken: z.string(),
        signupData: SignupDataSchema,
    })
    .meta({ id: 'SignupPayload' });

/**
 * The public IAM types, inferred rather than written. `../principal-context.ts`, `../user.ts` and
 * `../common.ts` re-export these under their public names.
 */
export type AbacPrincipalContextFromSchema = Wire.AbacPrincipalContextFromSchema;
export type PrincipalIdentityFromSchema = Wire.PrincipalIdentityFromSchema;
export type UserFromSchema = Wire.UserFromSchema;
export type UserArrayFromSchema = Wire.UserArrayFromSchema;
export type UserRefFromSchema = Wire.UserRefFromSchema;
export type UserRefArrayFromSchema = Wire.UserRefArrayFromSchema;
export type UpdateUserPayloadFromSchema = Wire.UpdateUserPayloadFromSchema;
export type DeleteByIdResultFromSchema = Wire.DeleteByIdResultFromSchema;
