import { buildApp } from './app.ts';

const app = await buildApp({
  logger: true,
  // .env.example lists ADMIN_KEY with an empty value: empty means unset.
  adminKey: process.env.ADMIN_KEY || undefined,
});

// Cloud Run passes the port in PORT. 4000 is the local default for the API.
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT) || 4000 });
