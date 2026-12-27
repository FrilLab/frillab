import { type FormEvent, useEffect, useState } from 'react';
import { Button } from '../../src/components/ui/button';
import { api, RequestError, type Role, type User } from './api';
import { explain, roleNames } from './copy';
import { Notice, useCopy, useSession, useTitle } from './ui';

const people = ['author', 'editor', 'admin'] as const satisfies Role[];

export function UsersPage() {
  const [t, locale] = useCopy();
  const session = useSession();
  useTitle(t.users);
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [role, setRole] = useState<Role>('author');
  const [busy, setBusy] = useState(false);
  useEffect(() => void api.users().then(({ items }) => setUsers(items), setError), []);
  const run = async (task: () => Promise<User>) => {
    setBusy(true);
    setError(null);
    try {
      const saved = await task();
      setUsers((old) => old && (old.some((u) => u.id === saved.id) ? old.map((u) => (u.id === saved.id ? saved : u)) : [...old, saved]));
      return true;
    } catch (e) {
      setError(e as RequestError);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (await run(() => api.addUser(String(new FormData(form).get('name')), role))) form.reset();
  };
  const tool = role === 'automation';
  return (
    <>
      <div className="page-head"><h1>{t.users}</h1></div>
      <form className="toolbar" onSubmit={add}>
        <input key={String(tool)} name="name" type={tool ? 'text' : 'email'} required autoComplete="off" aria-label={tool ? t.clientId : t.email} placeholder={tool ? t.clientId : t.email} />
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label={t.role}>
          {[...people, 'automation' as const].map((r) => <option key={r} value={r}>{roleNames[locale][r]}</option>)}
        </select>
        <Button type="submit" disabled={busy}>{t.addUser}</Button>
      </form>
      {error && <Notice tone="error">{explain(locale, error.code, error.detail)}</Notice>}
      {!users ? !error && <p className="quiet">{t.loading}</p> : (
        <ul className="record-list users">
          {users.map((user) => {
            const self = user.name === session.name;
            return (
              <li key={user.id} data-inactive={!user.active || undefined}>
                <strong>{user.name}</strong>
                <span>{!user.active ? t.inactive : user.linked ? '' : t.invited}</span>
                {self || user.role === 'automation' ? <span>{roleNames[locale][user.role]}</span> : (
                  <select value={user.role} disabled={busy || !user.active} aria-label={`${t.role}: ${user.name}`} onChange={(e) => void run(() => api.updateUser(user.id, { role: e.target.value as Role }))}>
                    {people.map((r) => <option key={r} value={r}>{roleNames[locale][r]}</option>)}
                  </select>
                )}
                {self ? <span /> : (
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => api.updateUser(user.id, { active: !user.active }))}>{user.active ? t.deactivate : t.activate}</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
