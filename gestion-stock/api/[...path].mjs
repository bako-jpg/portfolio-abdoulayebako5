import { createStockServer } from '../server.mjs';
import { createVercelHandler } from '../vercel-handler.mjs';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL est obligatoire pour le déploiement Vercel.');
}

const { handleRequest } = await createStockServer();

export default createVercelHandler(handleRequest);
