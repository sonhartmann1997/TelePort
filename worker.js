// Auto-assembled from ./worker-modules/*.js during 'vite build' (bun run build / npm run build)
// See ./worker-modules/ for the 19 modular worker files.
export default {
  async fetch() {
    return new Response("Run 'bun run build' or 'npm run build' before deploying.", { status: 200 });
  }
};
