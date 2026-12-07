import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, ScrollView, Text, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { webForm } from '../ui/webLayout';
import { useBlockStyles, Button, confirmAction, Empty, fallbackAccent, Field, makeStyles, PinField, radius, ThemeStatusBar, type } from '../ui';

export type AuthPhase = 'connect' | 'login' | 'invite' | 'pin' | 'setupPin';

export function LoadingScreen() {
  const s = useStyles();
  return <View style={s.loading}><ActivityIndicator color={fallbackAccent} size="large" /><Text style={s.lead}>Открываем данные на этом устройстве…</Text></View>;
}

/** Web: the database is held by another tab (or the page before a reload); reloading usually frees it. */
export function OtherTabScreen({ message, onReload }: { message: string; onReload: () => void }) {
  const s = useStyles();
  return <AuthFrame>
    <Text accessibilityRole="header" style={s.title}>Приложение открыто в другой вкладке</Text>
    <Text accessibilityLiveRegion="polite" style={s.lead}>{message}</Text>
    <Button testID="other-tab-reload" title="Обновить страницу" large onPress={onReload} />
  </AuthFrame>;
}

type InviteProps = {
  server: string; busy: boolean; error: string;
  inviteCode: string; setInviteCode: (v: string) => void;
  password: string; setPassword: (v: string) => void;
  confirmation: string; setConfirmation: (v: string) => void;
  showPassword: boolean; toggleShowPassword: () => void;
  passwordError: string;
  onSubmit: () => void; onBack: () => void;
};

/** Accepting an invitation: code + new password typed twice (validated by invitePassword.ts). */
export function InviteScreen(p: InviteProps) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  return <AuthFrame>
    <Text accessibilityRole="header" style={s.title}>Код приглашения</Text>
    <Text style={s.lead}>Введите код из сообщения администратора и придумайте пароль не короче 10 символов.</Text>
    <Text style={s.server}>Федерация: {p.server}</Text>
    <Field label="Код приглашения" value={p.inviteCode} onChangeText={p.setInviteCode} passwordField hint="Длинный код из сообщения. Удобнее скопировать и вставить." />
    <Field label="Новый пароль" value={p.password} onChangeText={p.setPassword} passwordField secureTextEntry={!p.showPassword} />
    <Field label="Повторите пароль" value={p.confirmation} onChangeText={p.setConfirmation} passwordField secureTextEntry={!p.showPassword}
      onSubmit={() => { if (!p.busy && p.inviteCode.trim().length === 64 && !p.passwordError) p.onSubmit(); }} />
    <Button title={p.showPassword ? 'Скрыть пароли' : 'Показать пароли'} kind="quiet" onPress={p.toggleShowPassword} />
    <Text accessibilityLiveRegion="polite" style={p.passwordError ? blockStyles.error : s.ok}>{p.passwordError || 'Пароли совпадают.'}</Text>
    <Button title={p.busy ? 'Создаём учётную запись…' : 'Создать учётную запись'} large onPress={p.onSubmit} disabled={p.busy || p.inviteCode.trim().length !== 64 || !!p.passwordError} />
    <Button title="Назад ко входу" kind="quiet" onPress={p.onBack} />
    {p.error ? <Text accessibilityLiveRegion="assertive" style={blockStyles.error}>{p.error}</Text> : null}
  </AuthFrame>;
}

type AuthProps = {
  phase: 'connect' | 'login' | 'pin' | 'setupPin';
  server: string; busy: boolean; error: string;
  serverInput: string; setServerInput: (v: string) => void;
  email: string; setEmail: (v: string) => void;
  password: string; setPassword: (v: string) => void;
  pin: string; setPin: (v: string) => void;
  onConnect: () => void; onScan: () => void;
  onSignIn: () => void; onInvite: () => void; onOtherServer: () => void;
  onPin: () => void; onReset: () => void;
  scanner: boolean; cameraGranted: boolean; onScanned: (value: string) => void; onCloseScanner: () => void;
  /** 0.8.7: the server refused this old version (426): «Скачать новую версию» / «Обновить страницу». */
  updateAction?: { title: string; onPress: () => void };
};

const titles = { connect: 'Подключение к федерации', login: 'Вход', pin: 'Введите PIN', setupPin: 'Придумайте PIN' };

export function AuthScreen(p: AuthProps) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const lead = p.phase === 'connect' ? 'Отсканируйте QR-код из приглашения или введите адрес сайта вашей федерации.'
    : p.phase === 'login' ? 'Войдите с почтой и паролем сотрудника.'
      : p.phase === 'pin' ? 'PIN защищает данные на этом устройстве. Он работает и без интернета.'
        : 'От 4 до 8 цифр. PIN нужно будет вводить при каждом запуске, даже без интернета.';
  return <AuthFrame>
    <View style={[s.brandMark, { backgroundColor: fallbackAccent }]}><Text style={s.brandMarkText}>ТКД</Text></View>
    <Text accessibilityRole="header" style={s.title}>{titles[p.phase]}</Text>
    <Text style={s.lead}>{lead}</Text>
    {p.phase === 'login' ? <Text style={s.server}>Федерация: {p.server}</Text> : null}
    {p.phase === 'connect' ? <>
      <Field label="Адрес сайта федерации" value={p.serverInput} onChangeText={p.setServerInput} placeholder="https://ваш-сервер.ru" hint="Можно ввести домен без https:// или отсканировать QR-код." urlField testID="server-url-input" onSubmit={p.onConnect} />
      <Button testID="server-url-continue" title="Продолжить" large onPress={p.onConnect} />
      <Button title="Сканировать QR-код" kind="outline" onPress={p.onScan} />
    </> : p.phase === 'login' ? <>
      <Field label="Электронная почта" value={p.email} onChangeText={p.setEmail} keyboardType="email-address" testID="login-email" />
      <Field label="Пароль" value={p.password} onChangeText={p.setPassword} secureTextEntry testID="login-password" onSubmit={() => { if (!p.busy) p.onSignIn(); }} />
      <Button testID="login-submit" title={p.busy ? 'Входим…' : 'Войти'} large onPress={p.onSignIn} disabled={p.busy} />
      <Button title="У меня есть код приглашения" kind="outline" onPress={p.onInvite} />
      <Button title="Другая федерация" kind="quiet" onPress={p.onOtherServer} />
    </> : <>
      <PinField testID="pin-input" label="PIN" value={p.pin} onChangeText={p.setPin} hint={p.phase === 'pin' ? undefined : 'Цифры скрыты точками. Запомните PIN: без него данные на этом устройстве не открыть.'} autoFocus />
      <Button testID="pin-submit" title={p.phase === 'pin' ? 'Открыть' : 'Сохранить PIN'} large onPress={p.onPin} />
      <Button title="Сменить федерацию и удалить данные с этого устройства" kind="quiet" onPress={() => confirmAction('Удалить данные с этого устройства?', 'Изменения, которые ещё не отправлены на сервер, будут потеряны.', 'Удалить', p.onReset)} />
    </>}
    {p.error ? <Text testID="auth-error" accessibilityLiveRegion="assertive" style={blockStyles.error}>{p.error}</Text> : null}
    {p.updateAction ? <Button testID="auth-update" title={p.updateAction.title} large onPress={p.updateAction.onPress} /> : null}
    <Modal visible={p.scanner} animationType="slide" onRequestClose={p.onCloseScanner}>
      <View style={s.scanner}>
        <View style={{ padding: 24, paddingTop: insets.top + 24 }}>
          <Text style={s.scannerTitle}>QR-код федерации</Text>
          <Text style={s.scannerHint}>Наведите камеру на QR-код из приглашения.</Text>
        </View>
        {p.cameraGranted ? <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (data?.trim()) p.onScanned(data.trim()); }} />
          : <View style={{ padding: 20 }}><Empty title="Нет доступа к камере" detail="Разрешите доступ к камере в настройках телефона или браузера или введите адрес вручную." action="Запросить доступ к камере" onAction={p.onScan} /></View>}
        <View style={{ padding: 20, paddingBottom: insets.bottom + 20 }}><Button title="Закрыть" large accent="#FFFFFF" onPress={p.onCloseScanner} /></View>
      </View>
    </Modal>
  </AuthFrame>;
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return <KeyboardAvoidingView style={s.auth} behavior="padding">
    <ThemeStatusBar />
    <ScrollView contentContainerStyle={[s.content, webForm, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 28 }]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </KeyboardAvoidingView>;
}

const useStyles = makeStyles(({ colors }) => ({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: colors.page },
  auth: { flex: 1, backgroundColor: colors.page },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 6 },
  brandMark: { width: 72, height: 72, borderRadius: radius.l, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  brandMarkText: { color: '#fff', fontSize: 23, fontWeight: '900' },
  title: { color: colors.ink, fontSize: 30, lineHeight: 36, fontWeight: '800' },
  lead: { color: colors.muted, fontSize: type.body, lineHeight: 23, marginBottom: 8 },
  server: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginBottom: 8 },
  ok: { color: colors.success, fontSize: type.body, marginVertical: 8 },
  // The camera screen stays dark in both themes.
  scanner: { flex: 1, backgroundColor: '#15293B' },
  scannerTitle: { color: '#FFFFFF', fontSize: 24, fontWeight: '800' },
  scannerHint: { color: '#D7E4EB', fontSize: type.body, marginTop: 8 },
}));
