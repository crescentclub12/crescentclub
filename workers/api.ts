import { onRequest, type Env } from '../functions/api/[[path]].ts';

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx?: { waitUntil?: (promise: Promise<unknown>) => void }
  ): Promise<Response> {
    const url = new URL(request.url);

    const path = url.pathname
      .split('/')
      .filter(Boolean);

    return onRequest({
      request,
      env,
      params: { path },
      waitUntil: ctx?.waitUntil ? (p) => ctx.waitUntil!(p) : undefined,
    });
  },
};
