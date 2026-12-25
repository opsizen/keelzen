// People who sign in with email and password: invite, change, sign out, remove. On a site: those who may work on it; without one: everybody.
import { useState } from 'react';
import { api, type Scope } from '../lib/api';
import { useTyped } from '../lib/editing';
import { useSession } from '../lib/session';
import { useI18n, useT } from '../i18n';
import { FormModal, useCreate } from '../ui/FormModal';
import { Btn, Card, CopyBtn, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHead, Support, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { Face } from '../ui/parts';

type Role = Exclude<Scope, 'read'>;
interface Person { id: string; name: string; email: string; role: Role; site: string | null; hasPassword: boolean; invitedUntil?: string; devices: number; lastSeenAt?: string }
interface Invite { person: Person; link: string; expiresAt: string; mail?: { sent: true; to: string } | { sent: false; why: 'off' | 'not_to_people' | 'failed'; error?: string } }
interface SiteRow { slug: string; name: string }

export default function People({ site }: { site?: string }) {
  const { t, fmt } = useI18n();
  const s = useSession();
  const run = useAction();
  const confirm = useConfirm();
  const list = useLoad(() => api.call<{ people: Person[] }>('people.list', site ? { site } : {}), [site]);
  const sites = useLoad(() => api.call<{ sites: SiteRow[] }>('site.list'), []);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Person | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const nameOf = (slug: string | null) => (slug ? sites.data?.sites.find((x) => x.slug === slug)?.name ?? slug : t('people.everySite'));
  const again = async (p: Person) => {
    if (p.hasPassword && !(await confirm(t('people.newLinkText', { name: p.name }), { ok: t('people.linkAgain') }))) return;
    const r = await run(() => api.call<Invite>('people.invite', { id: p.id }, site), '');
    if (r) { setInvite(r); list.reload(); }
  };
  const state = (p: Person) => (p.invitedUntil ? t('people.inviteOpen', { date: fmt.date(p.invitedUntil) }) : !p.hasPassword ? t('people.inviteOver') : p.lastSeenAt ? t('people.lastSeen', { when: fmt.relative(p.lastSeenAt) }) : '—');
  const add = <Btn kind="pri" icon="plus" onClick={() => setInviting(true)}>{t('people.invite')}</Btn>;
  return (
    <>
      <PageHead title={t('nav.people')} sub={t('people.sub')} actions={add} />
      <Card pad={false}>
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : !list.data ? <Loading /> : list.data.people.length === 0 ? <Empty icon="people" title={t('people.empty')}>{t('people.emptyHint')}</Empty> : (
          <div className="tbl-w">
            <table className="tbl fold">
              <thead><tr><th>{t('people.person')}</th><th>{t('people.role')}</th><th>{t('people.site')}</th><th>{t('people.seen')}</th><th /></tr></thead>
              <tbody>
                {list.data.people.map((p) => (
                  <tr key={p.id}>
                    <td><span className="row"><Face name={p.name} size={38} /><span className="grow"><b>{p.name}</b>{p.id === s.me.id && <> <Tag>{t('people.you')}</Tag></>}<span className="sub block wrap-any">{p.email}</span></span></span></td>
                    <td><Tag kind={p.role === 'admin' ? 'info' : 'mute'}>{t('role.' + p.role)}</Tag></td>
                    <td>{nameOf(p.site)}</td>
                    <td className="sub">{state(p)}</td>
                    <td className="num"><span className="row end"><Btn small icon="link" onClick={() => again(p)}>{t('people.linkAgain')}</Btn><Btn small onClick={() => setEditing(p)} aria-label={t('common.editOf', { name: p.name })}>{t('people.edit')}</Btn></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {inviting && <InvitePerson site={site} sites={sites.data?.sites ?? []} onClose={() => setInviting(false)} onDone={(r) => { setInviting(false); setInvite(r); list.reload(); }} />}
      {editing && <EditPerson person={editing} sites={sites.data?.sites ?? []} onClose={() => setEditing(null)} onDone={(gone) => {
        // Whoever changed what they are themselves gets the screens for it.
        if (editing.id === s.me.id && !gone) location.reload();
        setEditing(null);
        list.reload();
      }} />}
      {invite && <TheLink invite={invite} onClose={() => setInvite(null)} />}
    </>
  );
}

/** The link, once. What became of the email stands first: it says whether anything is left to do. */
function TheLink({ invite: { person, link, expiresAt, mail }, onClose }: { invite: Invite; onClose: () => void }) {
  const { t, fmt } = useI18n();
  return (
    <Modal title={t('people.link', { name: person.name })} onClose={onClose} footer={<Btn kind="pri" onClick={onClose}>{t('common.done')}</Btn>}>
      <div className="stack">
        {mail?.sent ? <p className="note info"><Icon name="check" /><span>{t('people.mailSent', { email: mail.to })}</span></p>
          : mail && <div className="note warn"><Icon name="warn" /><div>{t(mail.why === 'failed' ? 'people.mailFailed' : 'people.mailOff')}{mail.error && <Support text={mail.error} />}</div></div>}
        <div className="row"><code className="grow">{link}</code><CopyBtn text={link} /></div>
        <p className="hint">{t('people.linkUntil', { date: fmt.date(expiresAt), name: person.name })}</p>
      </div>
    </Modal>
  );
}

const ROLES: Role[] = ['content', 'design', 'publish', 'admin'];
/** Role and website. An admin is one for every website. */
function Access({ role, site, sites, errs, set }: { role: Role; site: string; sites: SiteRow[]; errs: Record<string, string>; set: (v: { role?: Role; site?: string }) => void }) {
  const t = useT();
  return (
    <>
      <fieldset>
        <legend className="lbl">{t('people.role')}</legend>
        {ROLES.map((r) => <label key={r} className="choice"><input type="radio" name="role" checked={role === r} onChange={() => set({ role: r })} /><span><b>{t('role.' + r)}</b><span className="sub block">{t(`role.${r}.more`)}</span></span></label>)}
        {errs.role && <span className="err">{errs.role}</span>}
      </fieldset>
      <Field label={t('people.site')} error={errs.site}>
        <select className="inp" value={role === 'admin' ? '' : site} disabled={role === 'admin'} onChange={(e) => set({ site: e.target.value })}>
          {sites.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
          <option value="">{t('people.everySite')}</option>
        </select>
      </Field>
    </>
  );
}

function InvitePerson({ site, sites, onClose, onDone }: { site?: string; sites: SiteRow[]; onClose: () => void; onDone: (r: Invite) => void }) {
  const t = useT();
  const { errs, busy, create } = useCreate(['name', 'email', 'role', 'site']);
  const { form: f, set, dirty } = useTyped({ name: '', email: '', role: 'content' as Role, site: site ?? (sites.length === 1 ? sites[0]!.slug : ''), send: true });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await create(() => api.call<Invite>('people.invite', { name: f.name.trim(), email: f.email.trim(), role: f.role, ...(f.site && f.role !== 'admin' ? { site: f.site } : {}), send: f.send }, site), '');
    if (r) onDone(r);
  };
  return (
    <FormModal dirty={dirty} title={t('people.invite')} onClose={onClose} errs={errs} footer={<Btn kind="pri" type="submit" form="invite-person" busy={busy}>{t('people.inviteSend')}</Btn>}>
      <form id="invite-person" className="form" onSubmit={submit}>
        <Field label={t('people.name')} error={errs.name}><input className="inp" autoFocus required maxLength={80} autoComplete="off" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={t('people.email')} error={errs.email}><input className="inp" type="email" required maxLength={254} autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Access role={f.role} site={f.site} sites={sites} errs={errs} set={set} />
        <label className="check"><input type="checkbox" checked={f.send} onChange={(e) => set({ send: e.target.checked })} />{t('people.mail')}</label>
      </form>
    </FormModal>
  );
}

function EditPerson({ person: p, sites, onClose, onDone }: { person: Person; sites: SiteRow[]; onClose: () => void; onDone: (gone?: boolean) => void }) {
  const t = useT();
  const confirm = useConfirm();
  const { errs, busy, create } = useCreate(['name', 'role', 'site']);
  const { form: f, set, dirty } = useTyped({ name: p.name, role: p.role, site: p.site ?? '' });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only what was changed here: a corrected name must not give back what somebody else took away from this person since.
    const next = { name: f.name.trim(), role: f.role, site: f.role === 'admin' ? null : f.site || null };
    const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== p[k as keyof typeof next]));
    if (await create(() => api.call('people.update', { id: p.id, ...patch }), t('common.saved'))) onDone();
  };
  const signOut = async () => {
    if (await confirm(t('people.confirmSignOut', { name: p.name }), { danger: true, ok: t('people.signOut') }) && await create(() => api.call('people.signOut', { id: p.id }), t('people.signedOut'))) onDone(true);
  };
  const remove = async () => {
    if (await confirm(t('people.confirmRemove', { name: p.name }), { danger: true, ok: t('people.remove') }) && await create(() => api.call('people.remove', { id: p.id }), t('people.removed'))) onDone(true);
  };
  return (
    <FormModal dirty={dirty} title={p.name} onClose={onClose} errs={errs} start={<Btn kind="bad" icon="trash" disabled={busy} onClick={remove}>{t('people.remove')}</Btn>} footer={<Btn kind="pri" type="submit" form="edit-person" busy={busy} disabled={!dirty}>{t('common.save')}</Btn>}>
      <form id="edit-person" className="form" onSubmit={save}>
        <Field label={t('people.name')} error={errs.name}><input className="inp" required maxLength={80} autoComplete="off" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Access role={f.role} site={f.site} sites={sites} errs={errs} set={set} />
        <div><Btn small icon="logout" disabled={busy} onClick={signOut}>{t('people.signOut')}</Btn></div>
      </form>
    </FormModal>
  );
}
