/** The parts of the Workers runtime used here. */
declare module 'cloudflare:workers' {
  export class WorkerEntrypoint<Env> {
    protected readonly env: Env;
    protected readonly ctx: { cache?: { purge(options: { tags: string[] }): Promise<{ success: boolean; errors: { code: number; message: string }[] }> } };
  }
  /** This Worker's own entrypoints. Calls through them pass the cache of that entrypoint. */
  export const exports: {
    PublicSite: { fetch(request: Request): Promise<Response>; purge(tags: string[]): Promise<void> };
  };
}
