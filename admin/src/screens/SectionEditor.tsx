// Section editor: the texts, links and pictures of the section as plain fields, or its HTML; live draft preview, inline errors with
// their fix, and the validation issues that point at this section. Save with Ctrl+S.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { saveOver, useSaveKey, useUnsaved } from '../lib/editing';
import { told } from '../lib/refused';
import { siteHref } from '../lib/router';
import { editsFit, sectionTexts, textPatch, type TextField, type TextGroup } from '../lib/sectionText';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Loading, PageHead, Tag, useConfirm, useLoad, useToast } from '../ui/kit';
import { LinkInput, useSitePaths, type SitePath } from '../ui/LinkInput';
import { PictureInput } from '../ui/Pictures';
import { Preview } from '../ui/Preview';

const CodeEditor = lazy(() => import('../ui/CodeEditor'));

interface Issue { code: string; message: string; fix: string; where: string }
interface Section { html: string; version: string }

export default function SectionEditor({ pageId, sectionId }: { pageId: string; sectionId: string }) {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const toast = useToast();
  const confirm = useConfirm();
  const paths = useSitePaths();
  const data = useLoad(async () => {
    const [sec, page] = await Promise.all([
      site.call<Section>('sections.get', { id: sectionId }),
      site.call<{ path: string | null; title: string }>('pages.get', { id: pageId }).catch(() => null),
    ]);
    return { sec, page };
  }, [site.slug, sectionId, pageId]);
  const [tab, setTab] = useState<'text' | 'html'>('text');
  /** The section as it is stored. */
  const [stored, setStored] = useState<Section>({ html: '', version: '' });
  const saved = stored.html;
  const [code, setCode] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [version, setVersion] = useState(0);
  const groups = useMemo(() => sectionTexts(saved), [saved]);
  const ops = useMemo(() => textPatch(groups, edits), [groups, edits]);
  const canEdit = s.can('sections.update') && s.can('sections.patch');
  const dirty = tab === 'html' ? code !== saved : ops.length > 0;
  useUnsaved(dirty);

  const show = useCallback((sec: Section) => { setStored(sec); setCode(sec.html); setEdits({}); }, []);
  const checkIssues = useCallback(async () => {
    if (!s.can('validate')) return;
    const r = await site.call<{ errors: Issue[]; warnings: Issue[] }>('validate').catch(() => null);
    if (r) setIssues([...r.errors.map((x) => ({ ...x, code: 'E:' + x.code })), ...r.warnings].filter((x) => x.where === 'section:' + sectionId));
  }, [s, site, sectionId]);
  useEffect(() => {
    if (!data.data) return;
    show(data.data.sec);
    void checkIssues();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.data]);

  const save = async () => {
    if (!canEdit || !dirty || busy) return;
    setBusy(true);
    setError(undefined);
    const sent = { code, edits };
    try {
      const read = () => site.call<Section>('sections.get', { id: sectionId });
      let patch = ops;
      const done = await saveOver<Section, unknown>({
        known: stored.version, changed: 'section_changed', read, versionOf: (now) => now.version,
        write: (ifVersion) => (tab === 'html' ? site.call('sections.update', { id: sectionId, html: code, ifVersion }) : site.call('sections.patch', { id: sectionId, ops: patch, ifVersion })),
        // Somebody else saved this section meanwhile. Edits of texts that they left alone go into their version.
        mayOverwrite: async (now) => {
          if (tab === 'html') return confirm(t('sections.confirmOverwrite'), { danger: true, ok: t('common.overwrite') });
          const fresh = sectionTexts(now.html);
          if (editsFit(groups, fresh, edits)) { patch = textPatch(fresh, edits); return true; }
          if (await confirm(t('sections.confirmLoad'), { danger: true, ok: t('sections.load') })) { show(now); setVersion((x) => x + 1); }
          return false;
        },
      });
      if (!done) return;
      const now = await read();
      setStored(now);
      // What was typed while it was saved stays, and is unsaved.
      setCode((x) => (x === sent.code ? now.html : x));
      setEdits((x) => Object.fromEntries(Object.entries(x).filter(([k, v]) => v !== sent.edits[k])));
      setVersion((x) => x + 1);
      toast(t('common.saved'));
      void checkIssues();
    } catch (e) {
      setError(e);
      toast(told(e, t), 'bad');
    } finally { setBusy(false); }
  };
  useSaveKey(() => void save());

  const revert = async () => { if (await confirm(t('sections.confirmRevert'), { danger: true, ok: t('sections.revert') })) { show(stored); setError(undefined); } };
  const open = async (to: 'text' | 'html') => {
    if (to === tab || (dirty && !(await confirm(t('sections.confirmRevert'), { danger: true, ok: t('sections.revert') })))) return;
    show(stored);
    setError(undefined);
    setTab(to);
  };

  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Loading />;
  return (
    <>
      <PageHead back={siteHref(site.slug, 'pages', pageId)} title={<span className="mono">{sectionId}</span>}
        sub={<>{data.data.page?.title ?? pageId} {dirty ? <Tag kind="warn">{t('sections.unsaved')}</Tag> : <Tag kind="ok">{t('common.saved')}</Tag>}</>}
        actions={canEdit && <>
          <Btn onClick={revert} disabled={!dirty} icon="undo">{t('sections.revert')}</Btn>
          <Btn kind="pri" icon="check" busy={busy} onClick={save} disabled={!dirty}>{t('common.save')} <kbd className="hide-sm">Ctrl S</kbd></Btn>
        </>} />
      {error ? <ErrorBox error={error} /> : null}
      {issues.length > 0 && (
        <div className="alert warn" role="status">
          <ul className="issues">
            {issues.map((x, i) => <li key={i}><Tag kind={x.code.startsWith('E:') ? 'bad' : 'warn'}>{x.code.replace(/^E:/, '')}</Tag> {x.message} <span className="fix">— {x.fix}</span></li>)}
          </ul>
        </div>
      )}
      <div className="editor-split">
        <div className="card">
          <div className="tabs in-card" role="tablist">
            {(['text', 'html'] as const).map((x) => <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => open(x)}>{t('sections.' + x)}</button>)}
          </div>
          {tab === 'html'
            ? <Suspense fallback={<Loading />}><CodeEditor value={code} onChange={setCode} label={t('sections.htmlLabel')} readOnly={!canEdit} /></Suspense>
            : groups.length === 0 ? <Empty icon="edit" title={t('text.none')}>{t('text.noneHint')}</Empty>
              : <div className="card-b texts">{groups.map((g) => <Group key={g.key} group={g} edits={edits} paths={paths} readOnly={!canEdit} set={(k, v) => setEdits((e) => ({ ...e, [k]: v }))} />)}</div>}
        </div>
        <Card title={t('preview.title')} pad={false} className="sticky">
          {data.data.page?.path ? <Preview site={site.slug} path={data.data.page.path} version={version} /> : <p className="card-b sub">{t('preview.noPath')}</p>}
        </Card>
      </div>
      <p className="hint">{tab === 'html' ? t('sections.help') : t('text.help')}</p>
    </>
  );
}

function Group({ group: g, edits, set, paths, readOnly }: { group: TextGroup; edits: Record<string, string>; set: (key: string, v: string) => void; paths: SitePath[]; readOnly: boolean }) {
  const t = useT();
  const name = g.kind === 'heading' ? t('text.heading', { n: g.level! }) : t('text.' + g.kind);
  const val = (f: TextField) => edits[f.key] ?? f.value;
  // The address of a button or link comes after its text, also when the link sits in the middle of a paragraph.
  const parts = [...g.fields.filter((f) => f.kind !== 'href'), ...g.fields.filter((f) => f.kind === 'href')];
  return (
    <div className="text-group" role="group" aria-label={name}>
      <span className="lbl">{name}</span>
      {parts.map((f) => {
        if (f.kind === 'href') return <LinkInput key={f.key} aria-label={t('text.href')} title={t('text.href')} readOnly={readOnly} paths={paths} value={val(f)} onChange={(v) => set(f.key, v)} />;
        if (f.kind === 'src') {
          const alt = g.fields.find((x) => x.kind === 'alt')!;
          return <PictureInput key={f.key} url required readOnly={readOnly} label={name} value={val(f)} onChange={(v) => set(f.key, v)} onPick={(p) => { if (p.alt) set(alt.key, p.alt); }} />;
        }
        if (f.kind === 'alt') return <input key={f.key} className="inp" aria-label={t('pic.alt')} placeholder={t('pic.alt')} readOnly={readOnly} value={val(f)} onChange={(e) => set(f.key, e.target.value)} />;
        return g.kind === 'heading' || g.kind === 'button' || (f.value.length < 50 && g.kind !== 'paragraph')
          ? <input key={f.key} className="inp" aria-label={name} readOnly={readOnly} value={val(f)} onChange={(e) => set(f.key, e.target.value)} />
          : <textarea key={f.key} className="inp grows" rows={Math.min(8, 1 + Math.ceil(f.value.length / 70))} aria-label={name} readOnly={readOnly} value={val(f)} onChange={(e) => set(f.key, e.target.value)} />;
      })}
    </div>
  );
}
