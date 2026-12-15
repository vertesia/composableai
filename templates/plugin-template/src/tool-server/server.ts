import { createToolServer } from '@vertesia/tools-sdk';
import type { Hono } from 'hono';
import { ServerConfig } from './config.js';
import { registerFederationRoutes } from './federation.js';

// Create server using tools-sdk
const server: Hono = createToolServer(ServerConfig);

// Sign-in with the organization's identity provider for VITE_AUTH_MODE=federated; 404 when not configured.
registerFederationRoutes(server);

export default server;
