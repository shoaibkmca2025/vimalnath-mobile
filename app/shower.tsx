import { router } from 'expo-router';

import { ConfigurationGridScreen } from '@/components/ConfigurationGridScreen';
import { useAppContent } from '@/lib/content-sync';
import { getSystemRange } from '@/lib/glass-calculator';
import { useAppUI } from '@/providers/AppUIProvider';

/**
 * The Shower Enclosure's layouts. A layout whose cutting-size rule the shop has given (Door, Fix + Door and Fix + Door + Fix, so far) opens the
 * glass calculator; the others say their sizes are on the way instead of using another system's formula.
 */
export default function ShowerScreen() {
  const { configurations, cutlistSystems, settings } = useAppContent();
  const { showToast } = useAppUI();
  // The name staff give the system in the admin, e.g. 16 × 35 Shower Enclosure.
  const title = cutlistSystems.find((system) => system.id === 'shower')?.name ?? '16 × 35 Shower Enclosure';
  const call = settings.phone ? ` Call the shop on ${settings.phone} for sizes.` : '';
  return (
    <ConfigurationGridScreen
      title={title}
      intro="Choose a shower enclosure layout for its glass cutting size and material list. Sizes for some layouts are coming soon."
      backLabel="Cutlist"
      backRoute="/cutlist"
      ownRoute="/shower"
      configurations={configurations.shower}
      onPick={(layout) =>
        getSystemRange(layout.name)
          ? router.push({ pathname: '/glass-calculator', params: { name: layout.name, backLabel: title, fallbackRoute: '/shower' } })
          : showToast(`Cutting sizes for ${layout.name} are coming soon.${call}`)
      }
    />
  );
}
