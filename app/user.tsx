import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AddressFields, addressErrors, type AddressDraft, type AddressErrors } from '@/components/AddressFields';
import { Button } from '@/components/Button';
import { InsetGroup } from '@/components/InsetGroup';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useLogOut } from '@/hooks/useLogOut';
import { fetchAccount, saveProfile, savedProfile, type Profile } from '@/lib/admin-sync';
import { formatPhone, isFullPhone } from '@/lib/format';
import { gstinProblem, HOME_STATE } from '@/lib/india';
import { pickProfilePhoto, saveProfilePhoto, useProfilePhoto } from '@/lib/profile-photo';
import { useAppUI } from '@/providers/AppUIProvider';
import { colors, type } from '@/theme';

type Form = Required<Profile>;
const EMPTY: Form = { name: '', business: '', phone: '', email: '', city: '', gstin: '', addressLine: '', area: '', landmark: '', state: '', pincode: '' };

const filled = (profile: Profile | null): Form => {
  const form = { ...EMPTY, ...Object.fromEntries(Object.entries(profile ?? {}).filter(([, value]) => typeof value === 'string')) } as Form;
  // A number saved before phones were checked is shown the new way, e.g. +91 98220-12345 → 98220 12345.
  return { ...form, phone: formatPhone(form.phone), state: form.state || HOME_STATE };
};

/** The address part of the profile, in the shape the address fields use. */
const addressOf = (form: Form): AddressDraft => ({ addressLine: form.addressLine, area: form.area, landmark: form.landmark, city: form.city, state: form.state, pincode: form.pincode });

/** The person using the app and their shop; shared with the shop so it knows who is ordering, and bills to the right GSTIN. */
export default function UserScreen() {
  const { showToast } = useAppUI();
  const [profile, setProfile] = useState<Form>(EMPTY);
  const [phoneDone, setPhoneDone] = useState(false);
  const [errors, setErrors] = useState<AddressErrors & { gstin?: string; business?: string }>({});
  const [saving, setSaving] = useState(false);
  const phoneOk = !profile.phone || isFullPhone(profile.phone);

  useEffect(() => {
    let live = true;
    // What this phone last saw first, then the shop's copy (which has anything changed in the office).
    void savedProfile().then((saved) => live && saved && setProfile(filled(saved)));
    fetchAccount().then(
      ({ profile: fresh }) => live && setProfile(filled(fresh)),
      () => {}, // Offline, or a shop server from before addresses: what's on the phone stays.
    );
    return () => {
      live = false;
    };
  }, []);

  const set = (key: keyof Form) => (value: string) => {
    setProfile((current) => ({ ...current, [key]: key === 'gstin' ? value.toUpperCase().replace(/\s/g, '') : value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const changeAddress = (next: AddressDraft) => {
    setProfile((current) => ({ ...current, ...next }));
    setErrors((current) => {
      const cleared = { ...current };
      for (const key of Object.keys(next) as (keyof AddressDraft)[]) cleared[key] = undefined;
      return cleared;
    });
  };

  const save = async () => {
    if (!phoneOk) {
      setPhoneDone(true);
      showToast('Enter all 10 digits of the mobile number.');
      return;
    }
    // The shop's address can be left empty (checkout asks for it), but once started it has to be whole.
    const address = addressOf(profile);
    const started = [address.addressLine, address.area, address.landmark, address.pincode].some((part) => part.trim());
    const found = { ...(started ? addressErrors(address) : {}), gstin: gstinProblem(profile.gstin) };
    if (Object.values(found).some(Boolean)) {
      setErrors(found);
      showToast('Check the highlighted details.');
      return;
    }
    setSaving(true);
    try {
      const trimmed = Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, value.trim()])) as Form;
      await saveProfile(trimmed);
      showToast('Your details are saved.');
    } catch {
      showToast('Couldn’t save your details. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const initials = profile.name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join('');
  const photo = useProfilePhoto();
  const { confirmLogOut, loggingOut } = useLogOut();

  const changePhoto = async (source: 'camera' | 'library') => {
    try {
      const picked = await pickProfilePhoto(source);
      if (!picked) return;
      await saveProfilePhoto(picked);
      showToast('Your photo is saved.');
    } catch (error) {
      showToast(error instanceof Error && error.message ? error.message : 'Couldn’t change your photo. Try again.');
    }
  };

  return (
    <Screen title="User" subtitle="Shared with Vimalnath, so the shop knows who is ordering" back={{ fallback: '/', label: 'Back' }} grouped>
      <View style={styles.avatarRow}>
        <View style={styles.avatar} accessible accessibilityLabel={photo ? 'Your photo' : `Initials ${initials || 'not set'}`}>
          {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory" /> : <Text style={styles.avatarText}>{initials || '?'}</Text>}
        </View>
        <View style={styles.flex}>
          <Text style={type.headline}>{profile.name.trim() || 'Your name'}</Text>
          <Text style={styles.muted}>{profile.business.trim() || 'Shop name'}</Text>
        </View>
      </View>

      <View style={styles.photoButtons}>
        <Button label={photo ? 'Retake Photo' : 'Take Photo'} icon="camera-outline" size="medium" variant="tinted" onPress={() => void changePhoto('camera')} style={styles.flex} />
        <Button label="Choose Photo" icon="images-outline" size="medium" variant="gray" onPress={() => void changePhoto('library')} style={styles.flex} />
      </View>

      <InsetGroup>
        <LinkRow icon="location" color={colors.tint} label="My Saved Addresses" detail="Shop, home, sites" to="/addresses" />
        <LinkRow icon="receipt" color={colors.green} label="My Orders" to="/orders" />
        <LinkRow icon="notifications" color={colors.red} label="Notification Settings" to="/notification-settings" />
      </InsetGroup>

      <Text style={styles.section} accessibilityRole="header">
        You
      </Text>
      <View style={styles.fields}>
        <TextField label="Name" value={profile.name} onChangeText={set('name')} placeholder="Full name" autoComplete="name" textContentType="name" autoCapitalize="words" />
        <TextField
          label="Phone"
          value={profile.phone}
          onChangeText={(text) => set('phone')(formatPhone(text))}
          onBlur={() => setPhoneDone(true)}
          error={phoneDone && !phoneOk ? 'Enter all 10 digits of the mobile number.' : undefined}
          placeholder="98220 12345"
          keyboardType="number-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
        />
        <TextField
          label="Email"
          value={profile.email}
          onChangeText={set('email')}
          placeholder="name@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
      </View>

      <Text style={styles.section} accessibilityRole="header">
        Your Shop
      </Text>
      <Text style={styles.sectionNote}>Printed on your GST bills. Deliveries go to your saved addresses.</Text>
      <View style={styles.fields}>
        <TextField label="Shop name" value={profile.business} onChangeText={set('business')} placeholder="Shop or firm name" textContentType="organizationName" autoCapitalize="words" />
        <TextField label="GSTIN (optional)" value={profile.gstin} onChangeText={set('gstin')} error={errors.gstin} placeholder="e.g. 27AAPFU0939F1ZV" autoCapitalize="characters" autoCorrect={false} maxLength={15} />
        <AddressFields value={addressOf(profile)} onChange={changeAddress} errors={errors} lineLabel="Shop address" />
      </View>

      <Button label="Save" onPress={() => void save()} loading={saving} />
      <Button label="Log Out" icon="log-out-outline" variant="gray" destructive loading={loggingOut} loadingLabel="Logging out…" onPress={confirmLogOut} style={styles.logOut} />
    </Screen>
  );
}

function LinkRow({ icon, color, label, detail, to }: { icon: 'location' | 'receipt' | 'notifications'; color: string; label: string; detail?: string; to: Href }) {
  return (
    <Pressable onPress={() => router.push(to)} accessibilityRole="button" style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      <Ionicons name={icon} size={20} color={color} />
      <Text style={styles.rowLabel}>{label}</Text>
      {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.tertiaryLabel} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 24 },
  avatar: { width: 60, height: 60, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint, borderRadius: 30 },
  logOut: { marginTop: 12 },
  photoButtons: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  avatarText: { ...type.title3, color: colors.white },
  muted: { ...type.subheadline, marginTop: 2, color: colors.secondaryLabel },
  section: { ...type.headline, marginTop: 8, marginBottom: 4 },
  sectionNote: { ...type.footnote, marginBottom: 12, color: colors.secondaryLabel },
  fields: { gap: 16, marginTop: 8, marginBottom: 28 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  rowPressed: { backgroundColor: colors.fill },
  rowLabel: { ...type.body, flex: 1 },
  rowDetail: { ...type.subheadline, color: colors.secondaryLabel },
});
