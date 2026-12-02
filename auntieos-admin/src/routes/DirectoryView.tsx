import { useNavigate, useRouteContext, useSearch } from '@tanstack/react-router';
import { Directory } from '../screens/Directory';
import { isAuntieAccess } from '../lib/access';
import { useKinRoute } from './useKinRoute';

/**
 * The `/directory` route. A thin reader for the two entry params Home's "Kin in
 * care" card sends (#1601): `?tab=kin` opens the Kin tab and `?inCare=1` narrows
 * it to the pets that card counts. Initial state only, so the operator can
 * switch tab or widen the filter afterwards without the URL fighting back.
 *
 * `?q=` is the search box's text (#1954), kept in the address so browser Back
 * from a kinfolk profile brings the list back as it was left.
 *
 * It also tells the screen whether an Auntie is signed in, from the access the
 * admin layout already resolved, so Add kinfolk is never drawn for her.
 */
export function DirectoryView() {
  const { tab, inCare, kin, kinView, q } = useSearch({ from: '/admin/directory' });
  const navigate = useNavigate();
  const kept = { ...(tab !== undefined ? { tab } : {}), ...(inCare !== undefined ? { inCare } : {}) };
  // #1893: a Kin opened from the Kin tab has its own address too.
  const { routedKin, onKinRouteChange } = useKinRoute(kin, kinView, (search, replace) => {
    void navigate({
      to: '/directory',
      search: { ...kept, ...(q !== undefined ? { q } : {}), ...search },
      replace,
    });
  });
  const { access } = useRouteContext({ from: '/admin' });
  return (
    <Directory
      isAuntie={isAuntieAccess(access)}
      initialTab={tab === 'kin' || kin !== undefined ? 'kin' : 'kinfolk'}
      initialKinInCare={inCare === '1'}
      initialQuery={q ?? ''}
      // #2005: the tab rides in `?tab=`, replaced as the Admin switches, so a
      // reload opens on it. Switching tab clears the search, and "In care"
      // belongs to the Kin tab, so neither is carried over.
      onTabChange={(next) =>
        void navigate({ to: '/directory', search: next === 'kin' ? { tab: 'kin' } : {}, replace: true })
      }
      onQueryChange={(next) => {
        // #1954: the search text rides in the address, replaced rather than
        // pushed, so Back from a kinfolk profile lands on the list as it was
        // left and typing adds no history entries.
        void navigate({
          to: '/directory',
          search: {
            ...kept,
            ...(kin !== undefined ? { kin } : {}),
            ...(kinView !== undefined ? { kinView } : {}),
            ...(next.trim() !== '' ? { q: next } : {}),
          },
          replace: true,
        });
      }}
      routedKin={routedKin}
      onKinRouteChange={onKinRouteChange}
    />
  );
}
