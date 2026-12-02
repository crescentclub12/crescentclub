
import type { Env } from '../functions/api/[[path]].ts';

export default {
  async fetch(_request: Request, env: Env): Promise<Response> {
    try {
      if (!env.DB) {
        return Response.json({ error: 'DB binding is missing' }, { status: 500 });
      }

      const result = await env.DB.exec(
        'CREATE TABLE IF NOT EXISTS worker_exec_test (id TEXT PRIMARY KEY);'
      );

      return Response.json({
        success: true,
        message: 'D1 exec works from the Worker',
        result,
      });
    } catch (err) {
      return Response.json({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      }, { status: 500 });
    }
  },
};

