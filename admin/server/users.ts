import type { Status } from '../../news/schema';
import { next } from '../../news/lifecycle';
import type { Principal } from './auth';
import { audit, type Database, violates } from './db';
import { ApiError } from './errors';

export const roles = ['admin', 'editor', 'author'] as const;
export type Role = (typeof roles)[number] | 'automation';
export type Identity = {
  id: string;
  role: Role;
  /** Email, or the client ID of a tool. Shown in the admin, never in public content. */
  name: string;
};
export type User = { id: string; name: string; role: Role; active: boolean; linked: boolean; createdAt: string };

export type Action = 'edit' | 'submit' | 'approve' | 'return' | 'publish' | 'archive' | 'delete';
type Target = { authorId: string; status: Status; live: boolean };

/**
 * Every permission on an article, in one place. The API enforces exactly this, and
 * the editor shows exactly these buttons.
 */
function permitted(who: Identity, action: Action, post: Target): boolean {
  const own = post.authorId === who.id;
  switch (action) {
    case 'edit':
    case 'submit':
    case 'delete':
      return who.role === 'admin' || own;
    case 'approve':
      // An administrator working alone may skip the review. An editor always reviews someone else's work.
      return who.role === 'admin' || (who.role === 'editor' && !own && post.status !== 'draft');
    case 'return':
      return who.role === 'admin' || who.role === 'editor' || own;
    case 'publish':
      return who.role === 'admin' || who.role === 'editor';
    case 'archive':
      return who.role === 'admin';
  }
}
function possible(action: Action, { status, live }: Target): boolean {
  if (action === 'archive') return live && status !== 'publishing';
  if (action === 'delete') return !live && status !== 'publishing';
  return next(status, action) !== null;
}
export const seesAll = (who: Identity) => who.role === 'admin' || who.role === 'editor';
export const canRead = (who: Identity, authorId: string) => seesAll(who) || authorId === who.id;
export const actionsFor = (who: Identity, post: Target): Action[] =>
  (['edit', 'submit', 'approve', 'return', 'publish', 'archive', 'delete'] as const).filter((a) => permitted(who, a, post) && possible(a, post));
export function demand(who: Identity, action: Action, post: Target) {
  if (!permitted(who, action, post)) throw new ApiError(403, 'auth.forbidden');
  if (!possible(action, post)) throw new ApiError(409, 'article.wrong_state', { detail: `${action} from ${post.status}` });
}

type Row = { id: string; identity_provider: string; identity_subject: string | null; email: string | null; role: Role; active: number; created_at: string };
const nameOf = (row: Row) => row.email ?? row.identity_subject ?? row.id;
const view = (row: Row): User => ({
  id: row.id, name: nameOf(row), role: row.role, active: row.active === 1, linked: row.identity_subject !== null, createdAt: row.created_at,
});

export class UserService {
  constructor(
    private readonly db: Database,
    private readonly now: () => Date,
  ) {}

  /**
   * Finds the account of a verified principal. Signing in never creates one: an
   * unknown person is refused, whoever arrives first.
   */
  async resolve({ provider, subject, email }: Principal): Promise<Identity> {
    let row = await this.db.prepare('SELECT * FROM users WHERE identity_provider = ? AND identity_subject = ?').bind(provider, subject).first<Row>();
    // First sign-in of an invited address: tie the account to the permanent ID from now on.
    if (!row && email)
      row = await this.db
        .prepare('UPDATE users SET identity_subject = ?, updated_at = ? WHERE identity_provider = ? AND email = ? AND identity_subject IS NULL AND active = 1 RETURNING *')
        .bind(subject, this.now().toISOString(), provider, email)
        .first<Row>();
    if (!row) throw new ApiError(403, 'auth.no_account');
    if (!row.active) throw new ApiError(403, 'auth.inactive');
    return { id: row.id, role: row.role, name: nameOf(row) };
  }

  async list(): Promise<User[]> {
    const { results } = await this.db.prepare('SELECT * FROM users ORDER BY active DESC, created_at').all<Row>();
    return results.map(view);
  }

  /** Invites a person by email, or registers the client ID of an Access service token as a tool. */
  async create(who: Identity, input: Record<string, unknown>): Promise<User> {
    const role = input.role as Role;
    const name = typeof input.name === 'string' ? input.name.trim().toLowerCase() : '';
    const tool = role === 'automation';
    if (!tool && !roles.includes(role)) throw new ApiError(422, 'user.role');
    if (tool ? !/^[a-z0-9.]{8,120}$/.test(name) : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name) || name.length > 254) throw new ApiError(422, 'user.name');
    const id = crypto.randomUUID();
    const at = this.now().toISOString();
    try {
      await this.db.batch([
        this.db
          .prepare('INSERT INTO users (id, identity_provider, identity_subject, email, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, tool ? 'access-service' : 'access', tool ? name : null, tool ? null : name, role, at, at),
        audit(this.db, at, who.id, 'user.create', 'user', id, role),
      ]);
    } catch (error) {
      if (violates(error, 'users.email') || violates(error, 'users.identity_subject')) throw new ApiError(409, 'user.exists');
      throw error;
    }
    return this.get(id);
  }

  private async get(id: string): Promise<User> {
    const row = await this.db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<Row>();
    if (!row) throw new ApiError(404, 'user.not_found');
    return view(row);
  }

  async update(who: Identity, id: string, input: Record<string, unknown>): Promise<User> {
    const current = await this.get(id);
    // Nobody can lock themselves out, so at least one administrator always remains.
    if (id === who.id) throw new ApiError(409, 'user.self');
    const role = (input.role ?? current.role) as Role;
    const active = input.active ?? current.active;
    if (typeof active !== 'boolean' || (role !== current.role && (!(roles as readonly Role[]).includes(role) || current.role === 'automation'))) throw new ApiError(422, 'user.role');
    const at = this.now().toISOString();
    // A reactivated person signs in afresh, which also helps someone whose Access identity was recreated.
    const relink = active && !current.active && current.role !== 'automation';
    try {
      await this.db.batch([
        // The administrator must still be one at this moment; two cannot remove each other at once.
        audit(this.db, at, who.id, 'user.update', 'user', {
          sql: "(SELECT ? FROM users WHERE id = ? AND role = 'admin' AND active = 1)", values: [id, who.id],
        }, `${role}, ${active ? 'active' : 'inactive'}`),
        this.db
          .prepare('UPDATE users SET role = ?, active = ?, identity_subject = CASE WHEN ? THEN NULL ELSE identity_subject END, updated_at = ? WHERE id = ?')
          .bind(role, Number(active), Number(relink), at, id),
      ]);
    } catch (error) {
      if (violates(error, 'audit_logs.target_id')) throw new ApiError(403, 'auth.forbidden');
      throw error;
    }
    return this.get(id);
  }
}
