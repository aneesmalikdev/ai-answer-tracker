import { buildApp } from './app.ts';

const app = buildApp({ logger: true });

// Cloud Run passes the port in PORT. 4001 is the local default for the worker.
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT) || 4001 });
