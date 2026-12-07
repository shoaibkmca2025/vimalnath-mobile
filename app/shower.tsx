import { Linking } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { useAppContent } from '@/lib/content-sync';

/**
 * The 16 × 35 Shower Cubicle. Its layouts, cutting-size rule and material list are still to come from the shop; until
 * they are in, this page says so and offers a call to the shop instead of a calculator with the wrong formula.
 */
export default function ShowerScreen() {
  const { cutlistSystems, settings } = useAppContent();
  const system = cutlistSystems.find((item) => item.id === 'shower');
  const phone = settings.phone.replace(/[^\d+]/g, '');
  return (
    // The name staff give the system in the admin, e.g. 16 × 35 Shower Cubicle.
    <Screen title={system?.name ?? '16 × 35 Shower Cubicle'} subtitle={system?.subtitle} back={{ fallback: '/cutlist', label: 'Cutlist' }} grouped>
      <EmptyState
        icon="time-outline"
        title="Cutting Sizes Coming Soon"
        message={`Layouts, glass sizes and the material list for the shower cubicle are being added to the app.${phone ? ' Until then, call the shop and we’ll work out the sizes with you.' : ''}`}
        action={phone ? { label: 'Call the Shop', onPress: () => void Linking.openURL(`tel:${phone}`).catch(() => {}) } : undefined}
      />
    </Screen>
  );
}
