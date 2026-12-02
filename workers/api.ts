import { onRequest } from '../functions/api/[[path]].ts';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    const path = url.pathname
      .split('/')
      .filter(Boolean);

    return onRequest({
      request,
      env,
      params: { path },
    });
  },
};

interface Env {
  DB?: D1Database;
  IMAGES_BUCKET?: R2Bucket;
  [key: string]: unknown;
}

interface D1Database {
  prepare(query: string): any;
  batch(statements: any[]): Promise<any[]>;
  exec(query: string): Promise<any>;
}

interface R2Bucket {
  put(key: string, value: any, options?: any): Promise<any>;
  get(key: string): Promise<any>;
  delete(key: string | string[]): Promise<void>;
  head(key: string): Promise<any>;
}
