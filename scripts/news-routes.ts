import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Connect, Plugin } from 'vite';

const NEWS = /^(\/(ko|ja))?\/news(\/|$)/;
const types: Record<string, string> = { json: 'application/json', xml: 'application/xml' };

/** Production serves `/ko/news`, and redirects `/ko/news/` to it. */
const trimSlash: Connect.NextHandleFunction = (req, res, next) => {
  const [path, query] = (req.url ?? '/').split('?');
  if (!NEWS.test(path) || !path.endsWith('/')) return next();
  res.writeHead(307, { location: path.replace(/\/+$/, '') + (query ? '?' + query : '') }).end();
};

/** News pages exist only after a build, so the dev server renders them on request. */
export function newsRoutes(): Plugin {
  return {
    name: 'frillab-news-routes',
    configurePreviewServer: (server) => void server.middlewares.use(trimSlash),
    configureServer(server) {
      server.middlewares.use(trimSlash);
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '/').split('?')[0];
        if (!NEWS.test(path)) return next();
        try {
          const { renderNews, NEWS_TEMPLATE } = (await server.ssrLoadModule('/scripts/build-news.tsx')) as typeof import('./build-news');
          const { files } = await renderNews({
            template: await readFile(join(server.config.root, NEWS_TEMPLATE), 'utf8'),
            content: process.env.NEWS_CONTENT_DIR ?? join(server.config.root, 'content'),
            mediaBase: process.env.MEDIA_PUBLIC_BASE_URL || '/media',
          });
          const name = decodeURIComponent(path.slice(1));
          const file = files.get(name);
          const page = files.get(name + '.html');
          if (file !== undefined) res.setHeader('content-type', types[name.split('.').pop()!] + '; charset=utf-8').end(file);
          else if (page !== undefined)
            res.setHeader('content-type', 'text/html; charset=utf-8').end(await server.transformIndexHtml(path, page));
          else res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
