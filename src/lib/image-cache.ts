import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import { Image } from 'expo-image';
import { Platform } from 'react-native';

const KEY = 'vimalnath:images-cached-for-install';

/**
 * Clears the picture cache once after each install or update, before the first screen shows (Android).
 *
 * On Android, expo-image caches the app's own pictures under their resource numbers, which are handed out afresh in
 * every build: after an update the same number can belong to a different picture. expo-image only starts a new cache
 * when the app's versionCode changes, and this app's builds all carry the same one. So after an update, old cached
 * pictures came back in the wrong places (a shower layout showing a sliding system's diagram). The time Android
 * records for the install or update changes with every one, so it marks when the cache must start again.
 */
export async function clearImageCacheAfterUpdate(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const installed = String((await Application.getLastUpdateTimeAsync()).getTime());
    if ((await AsyncStorage.getItem(KEY)) === installed) return;
    await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
    await AsyncStorage.setItem(KEY, installed);
  } catch {
    // Never holds up the app: at worst a picture stays as it was.
  }
}
