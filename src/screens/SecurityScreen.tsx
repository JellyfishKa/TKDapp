import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { changePassword, DeviceRow, listDevices, revokeDevice, revokeOtherDevices, totpDisable, totpDisableEmailCode, totpEnable, totpSetup, totpStatus } from '../api';
import { describeProblem } from '../errors';
import { shareText } from '../shareText';
import { cleanCode, codeComplete } from '../security/deviceLogin';
import { QrCode } from '../security/QrCode';
import { callWithSession } from '../security/session';
import { useBlockStyles, Button, Card, confirmAction, dateTime, Empty, Field, makeStyles, Notice, ScreenHeader, Section, space, type } from '../ui';
import { showAlert } from '../ui/dialog';

const PLATFORM_LABELS: Record<string, string> = { android: 'Приложение на Android', ios: 'Приложение на iPhone', web: 'Браузер' };
const problem = (error: unknown) => describeProblem(error, 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.').message;
/** «ABCD EFGH …»: easier to type into an authenticator by hand. */
const groupedKey = (secret: string) => secret.replace(/(.{4})/g, '$1 ').trim();

/** «Ещё» → «Аккаунт» → «Безопасность» (0.8.7): devices with access to the account and the authenticator app. */
export function SecurityScreen({ onBack }: { onBack: () => void }) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [totp, setTotp] = useState<{ enabled: boolean; enabledAt: string | null } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [disabling, setDisabling] = useState<null | 'totp' | 'email'>(null);
  /** Current password: needed to switch the authenticator on and to change the password. */
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [list, status] = await Promise.all([callWithSession(listDevices), callWithSession(totpStatus)]);
      setDevices(list); setTotp(status);
    } catch (loadError) { setError(problem(loadError)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setCodeError('');
    try { await action(); } catch (actionError) { setCodeError(problem(actionError)); } finally { setBusy(false); }
  }
  function signOutDevice(device: DeviceRow) {
    confirmAction('Выйти на этом устройстве?', `«${device.name}» больше не сможет работать в вашем аккаунте. Чтобы снова войти там, нужны пароль и подтверждение входа.`, 'Выйти',
      () => void run(async () => { await callWithSession((base, token) => revokeDevice(base, token, device.id)); await load(); }));
  }
  function signOutOthers() {
    confirmAction('Выйти на всех других устройствах?', 'Работать в аккаунте останется только это устройство. На остальных нужно будет войти заново с паролем и подтверждением.', 'Выйти на всех',
      () => void run(async () => {
        const result = await callWithSession(revokeOtherDevices);
        showAlert('Готово', result.revoked ? `Отключено устройств: ${result.revoked}.` : 'Других устройств не было.');
        await load();
      }));
  }
  function copyKey(secret: string) {
    // Web: straight to the clipboard; on a phone the share sheet has «Копировать».
    const copy = Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard
      ? navigator.clipboard.writeText(secret).then(() => 'copied' as const) : shareText(secret);
    void copy.then(result => { if (result === 'copied') showAlert('Ключ скопирован', 'Вставьте его в приложение-аутентификатор.'); },
      () => showAlert('Не удалось скопировать', 'Выделите ключ на экране и скопируйте его вручную.'));
  }
  function openAuthenticator(url: string) {
    void Linking.openURL(url).catch(() => showAlert('Приложение не найдено', 'Установите приложение-аутентификатор (например, Яндекс Ключ или Google Authenticator) или введите ключ в нём вручную.'));
  }
  const startSetup = () => run(async () => { setCode(''); setPassword(''); setSetup(await callWithSession(totpSetup)); });
  const passwordProblem = newPassword && newPassword.length < 10 ? 'Новый пароль — не короче 10 символов.'
    : repeatPassword && repeatPassword !== newPassword ? 'Пароли не совпадают.' : '';
  async function submitPassword() {
    setBusy(true); setPasswordError('');
    try {
      const result = await callWithSession((base, token) => changePassword(base, token, password, newPassword));
      setPassword(''); setNewPassword(''); setRepeatPassword(''); setChangingPassword(false);
      showAlert('Пароль изменён', result.revoked ? `На других устройствах выполнен выход: ${result.revoked}. Там нужно войти с новым паролем.` : 'Теперь входите с новым паролем.');
      await load();
    } catch (changeError) { setPasswordError(problem(changeError)); } finally { setBusy(false); }
  }
  const confirmSetup = () => run(async () => {
    await callWithSession((base, token) => totpEnable(base, token, code, password));
    setSetup(null); setCode(''); setPassword('');
    showAlert('Аутентификатор подключён', 'Теперь вход с нового устройства можно подтвердить кодом из этого приложения.');
    await load();
  });
  const sendDisableCode = () => run(async () => {
    const answer = await callWithSession(totpDisableEmailCode);
    setDisabling('email'); setCode('');
    showAlert('Код отправлен', `Письмо с кодом отправлено на ${answer.emailHint || 'вашу почту'}.`);
  });
  const confirmDisable = (method: 'totp' | 'email') => run(async () => {
    await callWithSession((base, token) => totpDisable(base, token, code, method));
    setDisabling(null); setCode('');
    showAlert('Аутентификатор отключён', 'Вход с нового устройства подтверждается кодом из письма или на другом устройстве.');
    await load();
  });

  const others = (devices || []).filter(device => !device.current && !device.revoked);
  return <View>
    <ScreenHeader title="Безопасность" purpose="Где открыт ваш аккаунт и как подтверждается вход с нового устройства. Нужен интернет." onBack={onBack} />
    {error ? <Notice tone="warning" title="Не удалось загрузить" detail={`${error} Нажмите, чтобы попробовать снова.`} onPress={() => void load()} /> : null}

    <Section title="Устройства" hint="Телефоны и браузеры, где вы входили в аккаунт. Если какое-то вам незнакомо, выйдите на нём и смените пароль.">
      {devices === null && !error ? <Text style={s.muted}>Загружаем…</Text> : null}
      {devices && !devices.length ? <Empty title="Устройств нет" detail="Здесь появятся телефоны и браузеры, где вы вошли." /> : null}
      {(devices || []).map(device => <Card key={device.id}>
        <Text testID={device.current ? 'security-device-current' : `security-device-${device.id}`} style={s.name}>{device.name}{device.current ? ' — это устройство' : ''}</Text>
        <Text style={s.muted}>{PLATFORM_LABELS[device.platform] || device.platform}</Text>
        <Text style={s.muted}>{device.revoked ? 'Выход выполнен' : `Последний раз в сети: ${dateTime(device.lastSeenAt) || '—'}`}</Text>
        {!device.current && !device.revoked ? <Button testID={`security-revoke-${device.id}`} title="Выйти на этом устройстве" kind="outline" onPress={() => signOutDevice(device)} disabled={busy} /> : null}
      </Card>)}
      {others.length ? <Button testID="security-revoke-others" title="Выйти на всех других" kind="danger" onPress={signOutOthers} disabled={busy} /> : null}
    </Section>

    <Section title="Приложение-аутентификатор" hint="Коды из приложения (Яндекс Ключ, Google Authenticator и другие) подтверждают вход с нового устройства, даже без почты.">
      {totp === null ? null : totp.enabled ? <Card>
        <Text testID="security-totp-enabled" style={s.name}>Подключено{totp.enabledAt ? ` ${dateTime(totp.enabledAt)}` : ''}</Text>
        {disabling ? <>
          <Text style={s.muted}>{disabling === 'email' ? 'Введите код из письма.' : 'Введите код из приложения-аутентификатора.'}</Text>
          <Field testID="security-totp-disable-code" label="Код из 6 цифр" value={code} onChangeText={value => setCode(cleanCode(value))} keyboardType="number-pad" maxLength={6} />
          <Button testID="security-totp-disable-confirm" title="Отключить" kind="danger" onPress={() => void confirmDisable(disabling)} disabled={busy || !codeComplete(code)} />
          {disabling === 'totp' ? <Button title="Нет доступа к приложению? Получить код на почту" kind="quiet" onPress={() => void sendDisableCode()} disabled={busy} /> : null}
          <Button title="Отмена" kind="quiet" onPress={() => { setDisabling(null); setCode(''); setCodeError(''); }} disabled={busy} />
        </> : <Button testID="security-totp-disable" title="Отключить аутентификатор" kind="outline" onPress={() => { setDisabling('totp'); setCode(''); }} disabled={busy} />}
      </Card> : setup ? <Card>
        <Text style={s.step}>1. Добавьте ключ в приложение-аутентификатор</Text>
        {Platform.OS === 'web'
          ? <><Text style={s.muted}>Отсканируйте QR-код телефоном в приложении-аутентификаторе или введите ключ вручную.</Text><QrCode testID="security-totp-qr" value={setup.otpauthUrl} /></>
          : <Button testID="security-totp-open" title="Открыть в приложении-аутентификаторе" icon="send" onPress={() => openAuthenticator(setup.otpauthUrl)} />}
        <Text style={s.label}>Ключ</Text>
        <Text testID="security-totp-secret" selectable style={s.secret}>{groupedKey(setup.secret)}</Text>
        <Button title="Скопировать ключ" kind="outline" onPress={() => copyKey(setup.secret)} />
        <Text style={s.step}>2. Введите код из приложения</Text>
        <Field testID="security-totp-code" label="Код из 6 цифр" value={code} onChangeText={value => setCode(cleanCode(value))} keyboardType="number-pad" maxLength={6} />
        <Field testID="security-totp-password" label="Текущий пароль" value={password} onChangeText={setPassword} secureTextEntry hint="Пароль, с которым вы входите в TKDapp." />
        <Button testID="security-totp-confirm" title={busy ? 'Проверяем…' : 'Подтвердить'} onPress={() => void confirmSetup()} disabled={busy || !codeComplete(code) || !password} />
        <Button title="Отмена" kind="quiet" onPress={() => { setSetup(null); setCode(''); setPassword(''); setCodeError(''); }} disabled={busy} />
      </Card> : <Card>
        <Text style={s.muted}>Не подключено.</Text>
        <Button testID="security-totp-setup" title="Подключить аутентификатор" kind="outline" onPress={() => void startSetup()} disabled={busy || changingPassword} />
      </Card>}
      {codeError ? <Text testID="security-error" accessibilityLiveRegion="assertive" style={blockStyles.error}>{codeError}</Text> : null}
    </Section>

    <Section title="Пароль" hint="Если вы получили письмо о входе, которого не делали, смените пароль. На других устройствах нужно будет войти заново.">
      {changingPassword ? <Card>
        <Field testID="security-password-current" label="Текущий пароль" value={password} onChangeText={setPassword} secureTextEntry />
        <Field testID="security-password-new" label="Новый пароль" value={newPassword} onChangeText={setNewPassword} secureTextEntry hint="Не короче 10 символов." />
        <Field testID="security-password-repeat" label="Повторите новый пароль" value={repeatPassword} onChangeText={setRepeatPassword} secureTextEntry error={passwordProblem || undefined} />
        <Button testID="security-password-save" title={busy ? 'Сохраняем…' : 'Сменить пароль'} onPress={() => void submitPassword()}
          disabled={busy || !password || newPassword.length < 10 || newPassword !== repeatPassword} />
        <Button title="Отмена" kind="quiet" onPress={() => { setChangingPassword(false); setPassword(''); setNewPassword(''); setRepeatPassword(''); setPasswordError(''); }} disabled={busy} />
        {passwordError ? <Text testID="security-password-error" accessibilityLiveRegion="assertive" style={blockStyles.error}>{passwordError}</Text> : null}
      </Card> : <Button testID="security-password-open" title="Сменить пароль" kind="outline" onPress={() => { setChangingPassword(true); setPassword(''); }} disabled={busy || !!setup} />}
    </Section>
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  name: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  muted: { color: colors.muted, fontSize: type.body, lineHeight: 22, marginTop: 2, marginBottom: 4 },
  step: { color: colors.ink, fontSize: type.body, fontWeight: '800', marginTop: space.m, marginBottom: 4 },
  label: { color: colors.muted, fontSize: type.small, fontWeight: '700', marginTop: space.m },
  secret: { color: colors.ink, fontSize: 18, fontWeight: '700', letterSpacing: 1, fontVariant: ['tabular-nums'], marginVertical: 6 },
}));
