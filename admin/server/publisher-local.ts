import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type FileChanges, parseManifest, type Publisher, type RemoteState } from './publisher';

/**
 * Runs the same static build on this machine. A snapshot builds beside the live
 * copy and replaces it only on success, mirroring production behaviour.
 */
export class LocalPublisher implements Publisher {
  private readonly states = new Map<string, RemoteState>();
  constructor(
    private readonly options: {
      /** Holds `content/` and `site/`. Never the repository's own content folder. */
      root: string;
      /** Content the site starts from. */
      seed: string;
      build: (contentDir: string, outDir: string) => Promise<void>;
    },
  ) {}
  private get content() {
    return join(this.options.root, 'content');
  }
  get site() {
    return join(this.options.root, 'site');
  }
  private next(ref: string, part: 'content' | 'site') {
    return join(this.options.root, 'next', ref, part);
  }

  async prepare() {
    await mkdir(this.options.root, { recursive: true });
    if (!(await readFile(join(this.site, 'index.html')).catch(() => null))) {
      await cp(this.options.seed, this.content, { recursive: true });
      await this.options.build(this.content, this.site);
    }
  }
  async submit(jobId: string, _title: string, changes: FileChanges) {
    const content = this.next(jobId, 'content');
    await cp(this.content, content, { recursive: true });
    for (const [path, value] of Object.entries(changes)) {
      const file = join(content, path.replace(/^content\//, ''));
      await mkdir(dirname(file), { recursive: true });
      if (value === null) await rm(file, { force: true });
      else await writeFile(file, value);
    }
    this.states.set(jobId, { state: 'pending' });
    this.options.build(content, this.next(jobId, 'site')).then(
      () => this.states.set(jobId, { state: 'ready' }),
      (error: Error) => this.states.set(jobId, { state: 'failed', reason: error.message.slice(0, 500) }),
    );
    return { ref: jobId, url: null };
  }
  async poll(ref: string): Promise<RemoteState> {
    return this.states.get(ref) ?? { state: 'failed', reason: 'The local server restarted during the build' };
  }
  async release(ref: string) {
    // Two open pages may ask at the same moment; the folders move only once.
    if (this.states.get(ref)?.state === 'released') return;
    this.states.set(ref, { state: 'released' });
    for (const part of ['content', 'site'] as const) {
      const target = part === 'content' ? this.content : this.site;
      await rm(target, { recursive: true, force: true });
      await rename(this.next(ref, part), target);
    }
  }
  async abandon(ref: string) {
    await rm(join(this.options.root, 'next', ref), { recursive: true, force: true });
  }
  async live() {
    const raw = await readFile(join(this.site, 'news/manifest.json'), 'utf8').catch(() => 'null');
    return parseManifest(JSON.parse(raw));
  }
}

/** The real site build, pointed at other folders. */
export const buildSite = (repository: string) => (contentDir: string, outDir: string) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn('npm', ['run', '--silent', 'build'], {
      cwd: repository,
      env: { ...process.env, NEWS_CONTENT_DIR: contentDir, SITE_OUT_DIR: outDir },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4000)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || 'Build failed'))));
  });
