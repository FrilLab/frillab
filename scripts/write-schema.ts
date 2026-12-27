import { mkdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { articleSchema, importSchema } from '../news/schema';

/** Generates the machine-readable contract. Tests fail when the output is stale. */
export const renderSchemas = () => ({
  'content/schema/news-article.v1.schema.json': toJson(articleSchema, 'FrilLab News article frontmatter'),
  'content/schema/news-import.v1.schema.json': toJson(importSchema, 'FrilLab News import request'),
});
const toJson = (schema: z.ZodType, title: string) =>
  JSON.stringify({ title, ...z.toJSONSchema(schema, { io: 'input' }) }, null, 2) + '\n';

if (process.argv[1] === import.meta.filename) {
  await mkdir('content/schema', { recursive: true });
  for (const [path, text] of Object.entries(renderSchemas())) await writeFile(path, text);
}
