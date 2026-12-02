import { useNavigate, useRouteContext, useSearch } from '@tanstack/react-router';
import { Inbox } from '../screens/Inbox';
import { isAuntieAccess } from '../lib/access';

/**
 * The Inbox at `/inbox`.
 *
 * It tells the screen whether an Auntie is signed in, from the access the
 * admin layout already resolved, so the business line's Channels panel is
 * never mounted for her. The rules give her none of its four reads.
 *
 * #1927: `?thread=<household>` opens that household's conversation on arrival
 * (Open on a "New message from a kinfolk" notification). Back from it drops
 * the search value, so the conversation does not open again on the list.
 */
export function InboxView() {
  const { access } = useRouteContext({ from: '/admin' });
  const { thread } = useSearch({ from: '/admin/inbox' });
  const navigate = useNavigate();
  return (
    <Inbox
      isAuntie={isAuntieAccess(access)}
      {...(thread ? { initialThreadId: thread } : {})}
      onThreadClosed={() => {
        if (thread) void navigate({ to: '/inbox', search: {}, replace: true });
      }}
    />
  );
}
