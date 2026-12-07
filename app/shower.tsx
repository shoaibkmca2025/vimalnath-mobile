import { ConfigurationGridScreen } from '@/components/ConfigurationGridScreen';
import { useAppContent } from '@/lib/content-sync';
import { useAppUI } from '@/providers/AppUIProvider';

/**
 * The 16 × 35 Shower Cubicle's layouts. Their cutting-size rule and material list are still to come from the shop, so
 * a layout says its sizes are on the way instead of opening the glass calculator with another system's formula.
 */
export default function ShowerScreen() {
  const { configurations, cutlistSystems, settings } = useAppContent();
  const { showToast } = useAppUI();
  const call = settings.phone ? ` Call the shop on ${settings.phone} for sizes.` : '';
  return (
    <ConfigurationGridScreen
      // The name staff give the system in the admin, e.g. 16 × 35 Shower Cubicle.
      title={cutlistSystems.find((system) => system.id === 'shower')?.name ?? '16 × 35 Shower Cubicle'}
      intro="Choose a shower cubicle layout. Glass cutting sizes are coming soon."
      backLabel="Cutlist"
      backRoute="/cutlist"
      ownRoute="/shower"
      configurations={configurations.shower}
      onPick={(layout) => showToast(`Cutting sizes for ${layout.name} are coming soon.${call}`)}
    />
  );
}
