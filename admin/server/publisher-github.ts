import { ApiError } from './errors';
import { type FileChanges, parseManifest, type Publisher, type RemoteState } from './publisher';

/** Reference of a job that needed no change. */
const NOTHING = 'none';
type Check = { name: string; status: string; conclusion: string | null };

/**
 * Publishes through a pull request, because `main` only accepts changes that
 * passed the required checks. A snapshot that does not build is never merged, so
 * the live site and its deployment stay as they were.
 */
export class GitHubPublisher implements Publisher {
  constructor(
    private readonly options: {
      repository: string;
      token: string;
      branch: string;
      siteUrl: string;
      requiredChecks: string[];
      fetch?: typeof fetch;
    },
  ) {}

  private async api<T>(method: string, path: string, body?: unknown, allow: number[] = []): Promise<T> {
    const response = await (this.options.fetch ?? fetch)(
      `https://api.github.com/repos/${this.options.repository}${path}`,
      {
        method,
        headers: {
          authorization: 'Bearer ' + this.options.token,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'frillab-admin',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    if (!response.ok && !allow.includes(response.status))
      throw new ApiError(502, 'publish.github', { detail: `${method} ${path.split('?')[0]} → ${response.status}` });
    return (response.status === 204 ? null : await response.json()) as T;
  }

  async submit(jobId: string, title: string, changes: FileChanges) {
    const { branch } = this.options;
    const base = await this.api<{ object: { sha: string } }>('GET', `/git/ref/heads/${branch}`);
    const commit = await this.api<{ tree: { sha: string } }>('GET', `/git/commits/${base.object.sha}`);
    // Deleting a path the tree does not have is an error, so look first.
    const existing = new Set<string>();
    if (Object.values(changes).includes(null)) {
      const tree = await this.api<{ tree: { path: string }[] }>('GET', `/git/trees/${commit.tree.sha}?recursive=1`);
      for (const item of tree.tree) existing.add(item.path);
    }
    const entries = Object.entries(changes)
      .filter(([path, content]) => content !== null || existing.has(path))
      .map(([path, content]) => ({
        path, mode: '100644', type: 'blob', ...(content === null ? { sha: null } : { content }),
      }));
    // Already gone from the repository, for example when a withdrawal is repeated.
    if (!entries.length) return { ref: NOTHING, url: null };
    const tree = await this.api<{ sha: string }>('POST', '/git/trees', { base_tree: commit.tree.sha, tree: entries });
    const created = await this.api<{ sha: string }>('POST', '/git/commits', { message: title, tree: tree.sha, parents: [base.object.sha] });
    const head = 'news/' + jobId;
    await this.api('POST', '/git/refs', { ref: 'refs/heads/' + head, sha: created.sha });
    const pull = await this.api<{ number: number; html_url: string }>('POST', '/pulls', {
      title, head, base: branch,
      body: 'Approved in the FrilLab News admin. The admin merges this after the required checks pass.\n\nPublish job: `' + jobId + '`',
    });
    return { ref: String(pull.number), url: pull.html_url };
  }

  private pull(ref: string) {
    return this.api<{ merged: boolean; state: string; mergeable_state: string; head: { sha: string; ref: string } }>('GET', '/pulls/' + ref);
  }

  async poll(ref: string): Promise<RemoteState> {
    if (ref === NOTHING) return { state: 'released' };
    const pull = await this.pull(ref);
    if (pull.merged) return { state: 'released' };
    if (pull.state === 'closed') return { state: 'failed', reason: 'closed' };
    if (pull.mergeable_state === 'dirty') return { state: 'failed', reason: 'conflict' };
    const { check_runs } = await this.api<{ check_runs: Check[] }>('GET', `/commits/${pull.head.sha}/check-runs?filter=latest&per_page=100`);
    const required = check_runs.filter((run) => this.options.requiredChecks.includes(run.name));
    const failed = required.find((run) => run.status === 'completed' && run.conclusion !== 'success');
    if (failed) return { state: 'failed', reason: failed.name };
    if (pull.mergeable_state === 'behind') {
      await this.api('PUT', `/pulls/${ref}/update-branch`, { expected_head_sha: pull.head.sha }, [422]);
      return { state: 'pending' };
    }
    const passed = this.options.requiredChecks.every((name) => required.some((run) => run.name === name && run.conclusion === 'success'));
    return { state: passed && ['clean', 'unstable', 'has_hooks'].includes(pull.mergeable_state) ? 'ready' : 'pending' };
  }

  async release(ref: string, title: string) {
    const pull = await this.pull(ref);
    if (pull.merged) return;
    await this.api('PUT', `/pulls/${ref}/merge`, { merge_method: 'squash', sha: pull.head.sha, commit_title: `${title} (#${ref})` });
  }

  async abandon(ref: string) {
    if (ref === NOTHING) return;
    const pull = await this.pull(ref);
    if (pull.merged || pull.state === 'closed') return;
    await this.api('PATCH', '/pulls/' + ref, { state: 'closed' });
    await this.api('DELETE', '/git/refs/heads/' + pull.head.ref, undefined, [404, 422]);
  }

  async live() {
    const response = await (this.options.fetch ?? fetch)(this.options.siteUrl + '/news/manifest.json?at=' + Date.now(), {
      headers: { 'cache-control': 'no-cache' },
    });
    // An unreachable site proves nothing. Treating it as empty would confirm a withdrawal.
    const manifest = response.ok ? ((await response.json().catch(() => null)) as { articles?: unknown } | null) : null;
    if (!Array.isArray(manifest?.articles)) throw new ApiError(502, 'publish.site_unreachable', { detail: String(response.status) });
    return parseManifest(manifest);
  }
}
