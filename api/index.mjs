// Vercel runs every file in api/ as a Function. vercel.json sends every /api/** address here; we hand it to our API.
export { handle as default } from '../server/api.mjs';
