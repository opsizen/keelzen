// What the admin loads only when somebody opens it: a screen, an editor, a dialog. After an upgrade the server has the files of the new version alone,
// while a tab that stayed open still asks for its own. Then a message stands in this one place, and the rest of the page stays with all that somebody
// typed there. An error while something is drawn ends here too: React would take the whole page away.
import { Component, lazy, Suspense, useEffect, useRef, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { focused } from '../lib/focus';
import { detailsOf } from '../lib/refused';
import { reload, useHasUnsaved, useRoute } from '../lib/router';
import { useT } from '../i18n';
import { Btn, Icon, Loading, Modal, Support } from './kit';

/** Its file did not come. After `renew` whoever shows it next asks for the file again. */
class NotLoaded extends Error {
  constructor(cause: unknown, readonly renew: () => void) { super('A part of the admin did not load.', { cause }); }
}

/**
 * Styles that did not come. Vite asks for each of them once and shows a part without them from then on, so the next try brings them itself.
 * Only those of the admin: what an extension of the browser puts into the page holds nothing up.
 */
const unstyled = new Set<HTMLLinkElement>();
window.addEventListener('error', ({ target }) => { if (target instanceof HTMLLinkElement && target.rel === 'stylesheet' && target.href.startsWith(location.origin + '/')) unstyled.add(target); }, true);
const styles = () => Promise.all([...unstyled].map((old) => new Promise((ok, no) => {
  const link = old.cloneNode() as HTMLLinkElement;
  link.onload = ok;
  link.onerror = no;
  unstyled.delete(old);
  old.replaceWith(link);
})));

/**
 * A component in a file of its own, for a `Part`. A `lazy` of React keeps its failure for good, so each failure makes a new one. Some browsers keep it too,
 * like Chromium up to version 151: there the second try fails at once, and only loading the page again helps.
 */
export function onDemand<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): ComponentType<ComponentProps<T>> {
  let Now: ComponentType<any>;
  const renew = () => { Now = lazy(() => styles().then(load).catch((e) => { throw new NotLoaded(e, renew); })); };
  renew();
  return (props) => <Now {...props} />;
}

interface State { failed?: { error: unknown }; pressed?: boolean }
/** Shows its children, `Loading` until they are there, and `NotThere` in their place when they do not come or cannot be drawn. `onClose`: they are a dialog. */
export class Part extends Component<{ onClose?: () => void; children: ReactNode }, State> {
  state: State = {};
  static getDerivedStateFromError = (error: unknown): State => ({ failed: { error } });
  componentDidCatch(error: unknown) { if (error instanceof NotLoaded) error.renew(); }
  again = (pressed: boolean) => this.setState({ failed: undefined, pressed });
  render() {
    const { onClose, children } = this.props, { failed, pressed } = this.state;
    if (failed) return <NotThere error={failed.error} pressed={pressed} onAgain={this.again} onClose={onClose} />;
    return <Suspense fallback={onClose ? null : <Loading />}>{children}</Suspense>;
  }
}

/** Says that something did not load or, with an `error` of another kind, cannot be drawn, and leads on. `pressed`: somebody has just tried again. */
export function NotThere({ error, pressed, onAgain, onClose }: { error?: unknown; pressed?: boolean; onAgain: (pressed: boolean) => void; onClose?: () => void }) {
  const t = useT();
  const unsaved = useHasUnsaved();
  // Under another address stands something else, which may well be there.
  const at = JSON.stringify(useRoute().parts), was = useRef(at);
  useEffect(() => { if (at !== was.current) onAgain(false); }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  const broken = error !== undefined && !(error instanceof NotLoaded), details = broken && detailsOf(error, t);
  const title = t(broken ? 'load.broken' : 'load.missing');
  const text = <><p>{t(broken ? 'load.brokenWhy' : 'load.missingWhy')}</p>{unsaved && <p>{t('load.unsaved')}</p>}{details && <Support text={details} />}</>;
  // The button that was pressed went away with the message, and the focus with it.
  const buttons = <>
    {!broken && <Btn autoFocus={!!onClose || (pressed && focused() === document.body)} onClick={() => onAgain(true)}>{t('common.retry')}</Btn>}
    <Btn kind={unsaved ? undefined : 'pri'} onClick={() => void reload()}>{t('load.again')}</Btn>
  </>;
  if (onClose) return <Modal title={title} onClose={onClose} footer={buttons}><div className="stack" role="alert">{text}</div></Modal>;
  return <div className={'note ' + (broken ? 'bad' : 'warn')} role="alert"><Icon name="warn" /><div className="grow"><b>{title}</b>{text}<div className="row wrap">{buttons}</div></div></div>;
}
