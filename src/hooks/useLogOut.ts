import { useState } from 'react';

import { deleteAccount, getAdminSyncStatus, logOut } from '@/lib/admin-sync';
import { confirmDestructive } from '@/lib/confirm';
import { clearProfilePhoto } from '@/lib/profile-photo';
import { useAppUI } from '@/providers/AppUIProvider';
import { useCart } from '@/providers/CartProvider';
import { useOrders } from '@/providers/OrdersProvider';

/**
 * Logging out, after asking: sends anything waiting, signs this phone out at the shop, and removes the account's
 * orders, cart and photo from the phone. The app then shows the login screen. Used by Settings, the menu and the
 * User screen, so all three do the same thing.
 */
export function useLogOut() {
  const { showToast } = useAppUI();
  const { clear } = useCart();
  const { clearOrders } = useOrders();
  const [loggingOut, setLoggingOut] = useState(false);

  // Logging out and deleting the account end the same way on this phone: its orders, cart and photo go.
  const leave = (action: () => Promise<void>, done: string) =>
    void (async () => {
      setLoggingOut(true);
      try {
        await action();
        clearOrders();
        clear();
        await clearProfilePhoto();
        showToast(getAdminSyncStatus().error ?? done);
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Something went wrong. Try again.');
      } finally {
        setLoggingOut(false);
      }
    })();

  const confirmDeleteAccount = () =>
    confirmDestructive(
      'Delete your account?',
      'Your name, phone number, email, addresses, photo and notifications are deleted, and you’re logged out on every phone. This can’t be undone. The shop keeps your past orders without your details, once they’re finished and paid. Tax invoices keep the details printed on them.',
      'Delete Account',
      () => leave(deleteAccount, 'Your account is deleted.'),
    );

  const confirmLogOut = () =>
    confirmDestructive('Log out?', 'Your order history and cart are removed from this phone. The shop keeps every order you sent.', 'Log Out', () => leave(logOut, 'You’re logged out.'));

  return { confirmLogOut, confirmDeleteAccount, loggingOut };
}
