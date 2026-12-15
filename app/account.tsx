import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddressFields, addressErrors, type AddressDraft } from '@/components/AddressFields';
import { BrandLockup } from '@/components/BrandLockup';
import { Button } from '@/components/Button';
import { SegmentedControl } from '@/components/SegmentedControl';
import { TextField } from '@/components/TextField';
import { getAdminSyncStatus, logIn, registerAccount } from '@/lib/admin-sync';
import { formatPhone, isFullPhone } from '@/lib/format';
import { useAppContent } from '@/lib/content-sync';
import { gstinProblem, HOME_STATE, stateOfGstin } from '@/lib/india';
import { pickProfilePhoto, saveProfilePhoto, type ProfilePhoto } from '@/lib/profile-photo';
import { colors, space, type } from '@/theme';

type Mode = 'login' | 'register';
type Form = { name: string; business: string; gstin: string; phone: string; password: string };
type Errors = Partial<Record<keyof Form | keyof AddressDraft | 'form' | 'photo', string>>;

const NO_ADDRESS: AddressDraft = { addressLine: '', area: '', landmark: '', city: '', state: HOME_STATE, pincode: '' };

const MODES: { value: Mode; label: string }[] = [
  { value: 'login', label: 'Log In' },
  { value: 'register', label: 'Create Account' },
];

/** Whether any part of the shop's address has been typed (the state starts filled in). */
const addressStarted = (address: AddressDraft) => [address.addressLine, address.area, address.landmark, address.city, address.pincode].some((part) => part.trim());

/**
 * The same checks the shop makes, so most mistakes show next to their field before anything is sent. Creating an
 * account needs only a name, the mobile number and a password; the photo, shop name and address are optional, but an
 * address that's begun must be complete.
 */
function check(mode: Mode, form: Form, address: AddressDraft): Errors {
  const errors: Errors = mode === 'register' && addressStarted(address) ? { ...addressErrors(address) } : {};
  if (mode === 'register' && !form.name.trim()) errors.name = 'Enter your name.';
  if (mode === 'register' && gstinProblem(form.gstin)) errors.gstin = gstinProblem(form.gstin);
  if (!isFullPhone(form.phone)) errors.phone = 'Enter your 10-digit mobile number.';
  if (mode === 'register' && form.password.length < 8) errors.password = 'Use at least 8 characters.';
  if (mode === 'login' && !form.password) errors.password = 'Enter your password.';
  return errors;
}

/** Shown instead of the app until the customer logs in; the root layout switches over once they have. */
export default function AccountScreen() {
  const insets = useSafeAreaInsets();
  const { settings } = useAppContent();
  const [mode, setMode] = useState<Mode>('login');
  const [form, setForm] = useState<Form>({ name: '', business: '', gstin: '', phone: '', password: '' });
  // The shop's address: it becomes the account's default delivery address.
  const [address, setAddress] = useState<AddressDraft>(NO_ADDRESS);
  // e.g. "You were logged out. Log in again." when the shop ended this phone's session.
  const [errors, setErrors] = useState<Errors>(() => ({ form: getAdminSyncStatus().error }));
  const [busy, setBusy] = useState(false);
  // Optional: taken with the front camera or chosen from the gallery, cropped square.
  const [photo, setPhoto] = useState<ProfilePhoto | null>(null);
  const register = mode === 'register';

  const choosePhoto = async (source: 'camera' | 'library') => {
    try {
      const picked = await pickProfilePhoto(source);
      if (!picked) return;
      setPhoto(picked);
      setErrors((current) => ({ ...current, photo: undefined }));
    } catch (error) {
      setErrors((current) => ({ ...current, photo: error instanceof Error ? error.message : 'Couldn’t open the camera.' }));
    }
  };

  const set = (key: keyof Form) => (value: string) => {
    // The mobile number: 10 digits shown 5 + 5 ("98765 43210"), after the fixed +91; a pasted +91 or 0 is dropped.
    const next = key === 'gstin' ? value.toUpperCase().replace(/\s/g, '') : key === 'phone' ? formatPhone(value) : value;
    setForm((current) => ({ ...current, [key]: next }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    // A GSTIN names its state in its first two digits: fill the state from it while it's still the default.
    const state = key === 'gstin' ? stateOfGstin(value) : undefined;
    if (state) setAddress((current) => (current.state === HOME_STATE || !current.state ? { ...current, state } : current));
  };

  const changeAddress = (next: AddressDraft) => {
    setErrors((current) => {
      const cleared = { ...current };
      for (const key of Object.keys(next) as (keyof AddressDraft)[]) if (next[key] !== address[key]) cleared[key] = undefined;
      return cleared;
    });
    setAddress(next);
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setErrors({});
  };

  const submit = async () => {
    const found = check(mode, form, address);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      if (register) {
        await registerAccount({
          name: form.name.trim(),
          business: form.business.trim(),
          gstin: form.gstin.trim(),
          email: '',
          phone: form.phone.replace(/\D/g, ''),
          password: form.password,
          addressLine: address.addressLine.trim(),
          area: address.area.trim(),
          landmark: address.landmark.trim(),
          city: address.city.trim(),
          state: address.state,
          pincode: address.pincode.trim(),
        });
        // Kept on the phone and sent to the shop; if the send fails it's retried on the next link to the shop.
        if (photo) void saveProfilePhoto(photo).catch(() => {});
      } else await logIn(form.phone.replace(/\D/g, ''), form.password);
    } catch (error) {
      setErrors({ form: error instanceof Error ? error.message : 'Something went wrong. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      {/* Android is edge-to-edge, so the window no longer resizes for the keyboard; iOS uses scroll insets instead. */}
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'android' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.column}>
            <BrandLockup />
            <View style={styles.titleBlock}>
              <Text style={type.largeTitle} accessibilityRole="header">
                {register ? 'Create Account' : 'Welcome'}
              </Text>
              <Text style={styles.subtitle}>
                {register ? 'Order from Vimalnath and follow every order here.' : 'Log in with your mobile number to see prices and order.'}
              </Text>
            </View>

            <SegmentedControl options={MODES} value={mode} onChange={switchMode} accessibilityLabel="Log in or create an account" />

            <View style={styles.fields}>
              {register && (
                <>
                  <View style={styles.photoBlock}>
                    <View style={[styles.photoCircle, errors.photo ? styles.photoCircleError : null]} accessible accessibilityLabel={photo ? 'Your photo' : 'No photo yet'}>
                      {photo ? (
                        <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="none" />
                      ) : (
                        <Ionicons name="person" size={44} color={colors.tertiaryLabel} />
                      )}
                    </View>
                    <View style={styles.photoButtons}>
                      <Button label={photo ? 'Retake Photo' : 'Take Photo'} icon="camera-outline" size="medium" variant="tinted" onPress={() => void choosePhoto('camera')} disabled={busy} style={styles.flex} />
                      <Button label="Choose Photo" icon="images-outline" size="medium" variant="gray" onPress={() => void choosePhoto('library')} disabled={busy} style={styles.flex} />
                    </View>
                    <Text style={styles.photoHint}>Photo (optional)</Text>
                    {errors.photo ? (
                      <Text style={styles.photoError} accessibilityRole="alert" accessibilityLiveRegion="polite">
                        {errors.photo}
                      </Text>
                    ) : null}
                  </View>
                  <TextField label="Name" value={form.name} onChangeText={set('name')} error={errors.name} placeholder="Full name" autoComplete="name" textContentType="name" autoCapitalize="words" editable={!busy} />
                </>
              )}
              <TextField
                label="Mobile number"
                prefix="+91"
                value={form.phone}
                onChangeText={set('phone')}
                error={errors.phone}
                placeholder="98765 43210"
                keyboardType="number-pad"
                maxLength={11}
                autoComplete="tel"
                textContentType="telephoneNumber"
                accessibilityLabel="Mobile number, 10 digits, after plus 91"
                editable={!busy}
              />
              <TextField
                label="Password"
                value={form.password}
                onChangeText={set('password')}
                error={errors.password}
                placeholder={register ? 'At least 8 characters' : 'Your password'}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={register ? 'new-password' : 'current-password'}
                textContentType={register ? 'newPassword' : 'password'}
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
                editable={!busy}
              />
              {register && (
                <>
                  <Text style={styles.section} accessibilityRole="header">
                    Your Shop (optional)
                  </Text>
                  <TextField label="Shop name (optional)" value={form.business} onChangeText={set('business')} error={errors.business} placeholder="Shop or firm name" textContentType="organizationName" autoCapitalize="words" editable={!busy} />
                  <TextField label="GSTIN (optional)" value={form.gstin} onChangeText={set('gstin')} error={errors.gstin} placeholder="e.g. 27AAPFU0939F1ZV" autoCapitalize="characters" autoCorrect={false} maxLength={15} editable={!busy} />
                  <AddressFields value={address} onChange={changeAddress} errors={errors} lineLabel="Shop address" />
                </>
              )}
            </View>

            <Button label={register ? 'Create Account' : 'Log In'} onPress={() => void submit()} loading={busy} />
            {errors.form ? (
              <Text style={styles.formError} accessibilityRole="alert" accessibilityLiveRegion="polite">
                {errors.form}
              </Text>
            ) : null}

            <Text style={styles.footnote}>
              {register
                ? 'Only your name, mobile number and a password are needed. A photo and your shop’s details, if you add them, go to Vimalnath so the shop knows who is ordering and where to deliver.'
                : `Forgot your password? ${settings.phone ? `Call the shop on ${settings.phone}` : 'Call the shop'} and they’ll set a new one.`}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.groupedBackground },
  // Centred on tall screens and tablets; scrolls when the keyboard takes the space.
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: space.gutter },
  column: { width: '100%', maxWidth: 440, alignSelf: 'center' },
  titleBlock: { marginTop: 28, marginBottom: 20 },
  subtitle: { ...type.subheadline, marginTop: 4, color: colors.secondaryLabel },
  fields: { gap: 14, marginTop: 20, marginBottom: 24 },
  section: { ...type.headline, marginTop: 10 },
  formError: { ...type.footnote, marginTop: 12, color: colors.red, textAlign: 'center' },
  flex: { flex: 1 },
  photoBlock: { alignItems: 'center', gap: 12, marginBottom: 4 },
  photoCircle: { width: 104, height: 104, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderRadius: 52, backgroundColor: colors.tertiaryFill, borderWidth: 2, borderColor: colors.card },
  photoCircleError: { borderColor: colors.red },
  photoButtons: { flexDirection: 'row', gap: 10, alignSelf: 'stretch' },
  photoError: { ...type.footnote, color: colors.red, textAlign: 'center' },
  photoHint: { ...type.footnote, color: colors.secondaryLabel, textAlign: 'center' },
  footnote: { ...type.footnote, marginTop: 20, color: colors.secondaryLabel, textAlign: 'center' },
});
