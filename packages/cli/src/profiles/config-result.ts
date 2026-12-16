/** What a sign-in saves into a profile: where the servers are, and the tokens it obtained. */
export interface ConfigResult {
    profile: string;
    account: string;
    project: string;
    studio_server_url: string;
    zeno_server_url: string;
    oauth_server_url?: string;
    token: string;
    id_token?: string;
    refresh_token?: string;
    expires_in?: number;
    access_token_expires_at?: number;
    /** Lifetime of `refresh_token` in seconds, as reported by the authorization server. */
    refresh_token_expires_in?: number;
    refresh_token_expires_at?: number;
    oauth_client_id?: string;
    oauth_resource?: string;
}
