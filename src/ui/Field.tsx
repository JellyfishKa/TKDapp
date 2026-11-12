import React, { useRef } from 'react';
import { KeyboardTypeOptions, Pressable, Text, TextInput, TextStyle, View } from 'react-native';
import { readableAccent } from '../theme';
import type { Palette } from './appearance';
import { radius, touch, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

type FieldProps = {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  hint?: string;
  /** Validation message shown under the field (red); it is also announced as the field's error. */
  error?: string;
  secureTextEntry?: boolean;
  passwordField?: boolean;
  keyboardType?: KeyboardTypeOptions;
  maxLength?: number;
  multiline?: boolean;
  /** Address field: URL keyboard, no capitals, no autocorrect (Gboard otherwise rewrites `http://` to `https://`). */
  urlField?: boolean;
  testID?: string;
  /** Enter on the keyboard (web) / «done» (phone): the same submit as the form's button. Give it to the last field only. */
  onSubmit?: () => void;
};

export function Field({ label, value, onChangeText, placeholder, hint, error, secureTextEntry, passwordField, keyboardType, maxLength, multiline, urlField, testID, onSubmit }: FieldProps) {
  const { colors } = useUiTheme();
  const s = useStyles();
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput
      testID={testID}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={[s.input, multiline && { minHeight: 96, textAlignVertical: 'top' }, error ? s.inputError : null]}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.faint}
      secureTextEntry={secureTextEntry}
      keyboardType={urlField ? 'url' : keyboardType}
      maxLength={maxLength}
      autoCapitalize={secureTextEntry || passwordField || urlField || keyboardType === 'email-address' ? 'none' : 'sentences'}
      autoCorrect={secureTextEntry || passwordField || urlField ? false : undefined}
      autoComplete={urlField ? 'off' : undefined}
      textContentType={urlField ? 'URL' : undefined}
      multiline={multiline}
      returnKeyType={onSubmit && !multiline ? 'done' : undefined}
      onSubmitEditing={onSubmit && !multiline ? onSubmit : undefined}
    />
    {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
  </View>;
}

type PinFieldProps = {
  label: string;
  value: string;
  onChangeText: (digits: string) => void;
  hint?: string;
  minLength?: number;
  maxLength?: number;
  autoFocus?: boolean;
  testID?: string;
};

/**
 * PIN entry that is masked on every platform.
 * Android drops the masking of `secureTextEntry` when it is combined with a numeric keyboard, so the typed digits
 * are never drawn by the native input at all: it is transparent, and the visible part is a row of dots.
 */
export function PinField({ label, value, onChangeText, hint, minLength = 4, maxLength = 8, autoFocus, testID }: PinFieldProps) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  const input = useRef<TextInput>(null);
  const slots = Math.max(minLength, Math.min(maxLength, value.length + 1));
  const ring = readableAccent(accent, colors);
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={s.pinBox}>
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={s.dots}>
        {Array.from({ length: slots }, (_, index) => <View key={index} style={[s.dot, index < value.length ? { backgroundColor: ring, borderColor: ring } : null]} />)}
      </View>
      <TextInput
        ref={input}
        testID={testID}
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityValue={{ text: value.length ? `введено цифр: ${value.length}` : 'пусто' }}
        style={s.pinInput}
        value={value}
        onChangeText={text => onChangeText(text.replace(/\D/g, '').slice(0, maxLength))}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={maxLength}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        caretHidden
        contextMenuHidden
        selectionColor="transparent"
        cursorColor="transparent"
        underlineColorAndroid="transparent"
      />
    </Pressable>
    {hint ? <Text style={s.hint}>{hint}</Text> : null}
  </View>;
}

const fieldLabel = (colors: Palette): TextStyle => ({ color: colors.ink, fontSize: type.small, fontWeight: '700', marginBottom: 6 });
export const useFieldStyles = makeStyles(({ colors }) => ({ label: fieldLabel(colors) }));

const useStyles = makeStyles(({ colors }) => ({
  field: { marginVertical: 7 },
  label: fieldLabel(colors),
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, paddingVertical: 10, color: colors.ink, fontSize: type.body },
  inputError: { borderColor: colors.danger },
  hint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 5 },
  error: { color: colors.danger, fontSize: type.small, lineHeight: 20, marginTop: 5 },
  pinBox: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: 64, justifyContent: 'center' },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.lineStrong, backgroundColor: 'transparent' },
  pinInput: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, color: 'transparent', backgroundColor: 'transparent', fontSize: 1, textAlign: 'center' },
}));
