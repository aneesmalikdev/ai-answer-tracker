import { createDb } from '@tracker/db';
import { buildApp } from './app.ts';

const { db, pool } = createDb();
const app = await buildApp({
  db,
  logger: true,
  // .env.example lists ADMIN_KEY with an empty value: empty means unset.
  adminKey: process.env.ADMIN_KEY || undefined,
});
app.addHook('onClose', () => pool.end());

// Cloud Run sends SIGTERM before it stops an instance. Closing lets requests
// in flight finish, then closes the database pool.
process.once('SIGTERM', () => void app.close());

// Cloud Run passes the port in PORT. 4000 is the local default for the API.
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT) || 4000 });
