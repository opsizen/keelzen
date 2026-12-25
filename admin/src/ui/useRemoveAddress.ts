// Takes an address off a website, from its settings and from the list of websites.
import type { SiteInfo, SiteState } from '../lib/session';
import { useT } from '../i18n';
import { useAction, useConfirm, useToast } from './kit';

/** `call`: runs a command on that website. False: it stays. For the main address the question names the one that takes its place. */
export function useRemoveAddress(): (call: SiteState['call'], domain: string) => Promise<boolean> {
  const t = useT();
  const run = useAction();
  const toast = useToast();
  const confirm = useConfirm();
  return async (call, domain) => !!(await run(async () => {
    const { domains, settings } = await call<SiteInfo>('site.get'), next = domains.find((d) => d !== domain);
    const main = next !== undefined && (settings.primaryDomain ?? domains[0]) === domain;
    if (!(await confirm(main ? t('settings.askMainDomain', { domain, next }) : t('settings.askDomain', { domain }), { danger: true, ok: t('common.remove') }))) return false;
    await call('site.domains.remove', { domain });
    toast(t('settings.domainGone', { domain }));
    return true;
  }, ''));
}
