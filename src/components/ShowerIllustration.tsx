import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

const INK = 'rgba(24,62,92,';

/** Drawn stand-in for the Shower Cubicle until staff add its photo in the admin: a tray, a fixed glass panel and a sliding door. */
export function ShowerIllustration() {
  return (
    <LinearGradient colors={['#e3eef6', '#7fa8c6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill}>
      <View style={styles.stage}>
        <View style={styles.pipe} />
        <View style={styles.head} />
        <View style={styles.rail} />
        <View style={[styles.panel, { left: 70 }]} />
        <View style={[styles.panel, styles.door]} />
        <View style={styles.handle} />
        <View style={styles.tray} />
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', alignSelf: 'center', top: '50%', width: 300, height: 200, marginTop: -100 },
  pipe: { position: 'absolute', left: 92, top: 16, width: 2, height: 40, backgroundColor: `${INK}0.45)` },
  head: { position: 'absolute', left: 80, top: 54, width: 26, height: 7, borderRadius: 4, backgroundColor: `${INK}0.45)` },
  rail: { position: 'absolute', left: 60, right: 50, top: 30, height: 3, borderRadius: 2, backgroundColor: `${INK}0.5)` },
  panel: {
    position: 'absolute',
    top: 33,
    width: 92,
    height: 140,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.75)',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  // The sliding door, drawn a little in front of the fixed panel it overlaps.
  door: { left: 146, top: 35, backgroundColor: 'rgba(255,255,255,0.24)' },
  handle: { position: 'absolute', left: 156, top: 92, width: 3, height: 28, borderRadius: 2, backgroundColor: `${INK}0.55)` },
  tray: { position: 'absolute', left: 54, right: 44, top: 175, height: 8, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.7)' },
});
