import { createApp } from './bootstrap.js';

const { app, env } = await createApp();
await app.listen(env.PORT);
console.log(`Artlift API çalışıyor: http://localhost:${env.PORT}/api/v1`);
