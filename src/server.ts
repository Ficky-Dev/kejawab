import { serve } from "@hono/node-server";
import { open } from "./core/db.js";
import { core } from "./core/index.js";
import { app } from "./http/index.js";
import { embeddings } from "./core/embed.js";
const db = open(),
  embed = embeddings(db);
const api = core(db, embed),
  web = await api.web.auth();
api.chat.cleanup();
setInterval(api.chat.cleanup, 3600000).unref();
embed?.start();
const server = serve({
  fetch: app(api, web).fetch,
  port: Number(process.env.PORT || 3000),
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close(() => db.close()));
