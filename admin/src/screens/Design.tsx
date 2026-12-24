// Design: color tokens with swatches and contrast check, fonts, spacing, radius, shapes, motion; presets; components list; fonts and scripts of
// the site.
import { useEffect, useState } from 'react';
import { useUnsaved } from '../lib/editing';
import { useSession, useSite } from '../lib/session';
import { useT } from '../i18n';
import { Btn, Card, Empty, ErrorBox, Field, Loading, PageHead, Tag, useAction, useConfirm, useLoad } from '../ui/kit';
import { contrastRatio } from './shared';
import { MOTION } from '../../../src/core/motion';
import { FontFiles, Scripts, type Font } from './SiteFiles';

type Pair = [number, number];
interface Tokens {
  preset?: string;
  colors: Record<string, string>;
  fonts: { heading: { family: string; weight?: number }; body: { family: string; weight?: number }; accent?: { family: string; weight?: number } };
  fontSize: Record<string, Pair>;
  space: Record<string, number>;
  radius: Record<string, number>;
  shape: { card: string; button: string; input: string };
  motion?: Partial<typeof MOTION>;
  [k: string]: unknown;
}
interface Contrast { pair: string; ratio: number; min: number; fix: string; suggestion: { role: string; color: string } }
interface Preset { id: string; name: string; note?: string; colors: Record<string, string> }

const PAIRS: [string, string][] = [['ink', 'surface'], ['ink-soft', 'surface'], ['muted', 'surface'], ['primary-ink', 'primary'], ['accent-ink', 'accent'], ['ink', 'surface-alt']];
const RADII = ['none', 's', 'm', 'l', 'pill'];

export default function Design() {
  const t = useT();
  const s = useSession();
  const site = useSite();
  const run = useAction();
  const confirm = useConfirm();
  const data = useLoad(async () => {
    const [tok, presets, fonts, comps] = await Promise.all([
      site.call<{ tokens: Tokens; contrast: Contrast[] }>('tokens.get'),
      site.call<{ presets: Preset[] }>('tokens.presets').catch(() => ({ presets: [] })),
      site.call<{ fonts: Font[] }>('fonts.list').catch(() => ({ fonts: [] })),
      site.call<{ components: { name: string; description?: string; bytes: number }[] }>('components.list').catch(() => ({ components: [] })),
    ]);
    return { ...tok, presets: presets.presets, fonts: fonts.fonts, components: comps.components };
  }, [site.slug]);
  /** The list after a font was added or deleted: loading everything again would lose what is not saved. */
  const [fonts, setFonts] = useState<Font[]>();
  const [tok, setTok] = useState<Tokens | null>(null);
  const [contrast, setContrast] = useState<Contrast[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data.data) { setTok(structuredClone(data.data.tokens)); setContrast(data.data.contrast); } }, [data.data]);
  const dirty = !!tok && !!data.data && JSON.stringify(tok) !== JSON.stringify(data.data.tokens);
  useUnsaved(dirty);
  if (data.error) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data || !tok) return <Loading />;
  const canEdit = s.can('tokens.update');
  const setColor = (role: string, v: string) => setTok({ ...tok, colors: { ...tok.colors, [role]: v } });
  const save = async () => {
    setBusy(true);
    const { preset: _p, ...patch } = tok;
    if (!tok.fonts.accent && data.data!.tokens.fonts.accent) (patch.fonts as Record<string, unknown>) = { ...tok.fonts, accent: null };
    const r = await run(() => site.call<{ tokens: Tokens; contrast: Contrast[] }>('tokens.update', { patch }));
    setBusy(false);
    if (r) { data.set({ ...data.data!, tokens: r.tokens, contrast: r.contrast }); }
  };
  const applyPreset = async (p: Preset) => {
    if (!(await confirm(t('design.confirmPreset', { name: p.name }), { danger: dirty, ok: t('design.apply') }))) return;
    const r = await run(() => site.call<{ tokens: Tokens; contrast: Contrast[] }>('tokens.applyPreset', { preset: p.id }), t('design.presetApplied'));
    if (r) data.set({ ...data.data!, tokens: r.tokens, contrast: r.contrast });
  };
  return (
    <>
      <PageHead title={t('nav.design')} sub={t('design.sub')} actions={canEdit && <>
        <Btn disabled={!dirty} onClick={() => setTok(structuredClone(data.data!.tokens))}>{t('common.reset')}</Btn>
        <Btn kind="pri" icon="check" busy={busy} disabled={!dirty} onClick={save}>{t('common.save')}</Btn>
      </>} />
      <div className="split">
        <div className="stack">
          <Card title={t('design.colors')}>
            <fieldset disabled={!canEdit} className="colors">
              {Object.entries(tok.colors).map(([role, v]) => (
                <label key={role} className="color">
                  <input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : '#000000'} onChange={(e) => setColor(role, e.target.value)} aria-label={role} />
                  <span className="grow"><b>{role}</b><input className="inp sm mono" value={v} onChange={(e) => setColor(role, e.target.value)} aria-label={role + ' hex'} /></span>
                </label>
              ))}
            </fieldset>
          </Card>
          <Card title={t('design.contrast')}>
            <div className="contrast">
              {PAIRS.filter(([a, b]) => tok.colors[a] && tok.colors[b]).map(([fg, bg]) => {
                const r = contrastRatio(tok.colors[fg]!, tok.colors[bg]!);
                return (
                  <div key={fg + bg} className="cpair">
                    <span className="sample" style={{ color: tok.colors[fg], background: tok.colors[bg] }}>Aa</span>
                    <span className="grow sub">{fg} / {bg}</span>
                    <Tag kind={r >= 4.5 ? 'ok' : r >= 3 ? 'warn' : 'bad'}>{r >= 4.5 ? '▲' : '▼'} {r}:1</Tag>
                  </div>
                );
              })}
            </div>
            {contrast.length > 0 && !dirty && (
              <ul className="issues">
                {contrast.map((c) => (
                  <li key={c.pair}>⚠ {c.pair}: {c.ratio}:1 — {c.fix} {canEdit && <Btn small onClick={() => setColor(c.suggestion.role, c.suggestion.color)}>{t('design.useSuggestion')}</Btn>}</li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('design.typography')}>
            <fieldset disabled={!canEdit} className="form">
              <div className="grid g3">
                {(['heading', 'body', 'accent'] as const).map((role) => {
                  const cur = tok.fonts[role];
                  return (
                    <Field key={role} label={t('design.font.' + role)}>
                      <select className="inp" value={cur?.family ?? ''} onChange={(e) => setTok({ ...tok, fonts: { ...tok.fonts, [role]: e.target.value ? { ...(cur ?? {}), family: e.target.value } : undefined } })}>
                        {role === 'accent' && <option value="">—</option>}
                        {(fonts ?? data.data!.fonts).map((f) => <option key={f.id} value={f.id}>{f.family}</option>)}
                      </select>
                    </Field>
                  );
                })}
              </div>
            </fieldset>
          </Card>
          <Card title={t('design.spacingRadius')}>
            <fieldset disabled={!canEdit} className="form">
              <div className="num-grid">
                {Object.entries(tok.space).map(([k, v]) => (
                  <Field key={k} label={`space ${k}`}><input className="inp sm" type="number" step="0.05" value={v} onChange={(e) => setTok({ ...tok, space: { ...tok.space, [k]: Number(e.target.value) } })} /></Field>
                ))}
              </div>
              <div className="num-grid">
                {Object.entries(tok.radius).map(([k, v]) => (
                  <Field key={k} label={`radius ${k}`}><input className="inp sm" type="number" value={v} onChange={(e) => setTok({ ...tok, radius: { ...tok.radius, [k]: Number(e.target.value) } })} /></Field>
                ))}
              </div>
              <div className="grid g3">
                {(['card', 'button', 'input'] as const).map((k) => (
                  <Field key={k} label={t('design.shape.' + k)}>
                    <select className="inp" value={tok.shape[k]} onChange={(e) => setTok({ ...tok, shape: { ...tok.shape, [k]: e.target.value } })}>{RADII.map((r) => <option key={r}>{r}</option>)}</select>
                  </Field>
                ))}
              </div>
            </fieldset>
          </Card>
          <Card title={t('design.motion')}>
            <fieldset disabled={!canEdit} className="form">
              <div className="grid g3">
                {([['duration', 0, 5000, 50], ['distance', 0, 200, 2], ['stagger', 0, 1000, 10]] as const).map(([k, min, max, step]) => (
                  <Field key={k} label={t('design.motion.' + k)}><input className="inp sm" type="number" min={min} max={max} step={step} value={tok.motion?.[k] ?? MOTION[k]} onChange={(e) => setTok({ ...tok, motion: { ...tok.motion, [k]: Number(e.target.value) } })} /></Field>
                ))}
              </div>
              <p className="hint">{t('design.motionHint')}</p>
            </fieldset>
          </Card>
        </div>
        <div className="stack">
          <Card title={t('design.presets')} pad={false}>
            <ul className="presets">
              {data.data.presets.map((p) => (
                <li key={p.id}>
                  <span className="swatches" aria-hidden="true">{['primary', 'accent', 'ink', 'surface-alt', 'surface-dark'].map((r) => <i key={r} style={{ background: p.colors[r] }} />)}</span>
                  <span className="grow"><b>{p.name}</b>{tok.preset === p.id && <> <Tag kind="info">{t('design.current')}</Tag></>}<small className="sub block">{p.note}</small></span>
                  {s.can('tokens.applyPreset') && <Btn small onClick={() => applyPreset(p)}>{t('design.apply')}</Btn>}
                </li>
              ))}
            </ul>
          </Card>
          <Card title={t('design.components')} pad={false}>
            {data.data.components.length === 0 ? <Empty icon="layers" title={t('design.noComponents')}>{t('design.noComponentsHint')}</Empty> : (
              <ul className="simple">
                {data.data.components.map((c) => <li key={c.name}><code>{c.name}</code><span className="sub grow">{c.description}</span><span className="sub">{c.bytes} B</span></li>)}
              </ul>
            )}
          </Card>
          <FontFiles fonts={fonts ?? data.data.fonts} onChange={setFonts} />
          <Scripts />
        </div>
      </div>
    </>
  );
}
