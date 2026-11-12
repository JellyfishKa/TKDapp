import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loginStatus, resendLoginCode, SignedIn, verifyLogin } from '../api';
import {
  afterCodeError, afterResend, afterResendError, afterStatus, afterStatusError, cancelWaiting, chooseMethod, cleanCode, codeComplete,
  expireIfLate, LoginChallenge, LoginMethod, METHOD_LABELS, POLL_INTERVAL_MS, resendSecondsLeft, startVerification, VerificationState,
} from '../security/deviceLogin';
import { useBlockStyles, Button, Field, makeStyles, ThemeStatusBar, type, useUiTheme } from '../ui';
import { webForm } from '../ui/webLayout';

type Props = {
  server: string;
  challenge: LoginChallenge;
  deviceId: string;
  /** The second factor passed: App continues the sign-in with this session. */
  onSignedIn: (session: SignedIn) => Promise<void>;
  /** «Войти заново»: back to e-mail and password. */
  onStartOver: () => void;
};

/** «Подтвердите вход» (0.8.7): a sign-in from a new device confirmed by a code or on another trusted device. */
export function DeviceVerification({ server, challenge, deviceId, onSignedIn, onStartOver }: Props) {
  const { colors } = useUiTheme();
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<VerificationState>(() => startVerification(challenge, Date.now()));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const stateRef = useRef(state);
  stateRef.current = state;
  const finished = useRef(false);

  // Once a second: the resend countdown and the expiry of the challenge.
  useEffect(() => {
    const timer = setInterval(() => { const at = Date.now(); setNow(at); setState(current => expireIfLate(current, at)); }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Waiting for approval on the other device: /login/status every 3 s.
  useEffect(() => {
    if (!state.waiting || state.ended) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const answer = await loginStatus(server, challenge.challengeId, deviceId);
        if (stopped) return;
        if (answer.status === 'approved' && answer.token && answer.refreshToken && answer.staff) {
          finished.current = true; setBusy(true);
          try { await onSignedIn(answer as SignedIn); } finally { setBusy(false); }
          return;
        }
        setState(current => afterStatus(current, answer.status));
      } catch (error) {
        if (stopped) return;
        setState(current => afterStatusError(current, error));
      }
      if (!stopped && stateRef.current.waiting && !stateRef.current.ended) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
    return () => { stopped = true; clearTimeout(timer); };
  }, [state.waiting, state.ended]);

  async function submit() {
    if (state.method === 'app' || !codeComplete(code) || busy) return;
    setBusy(true);
    try {
      const session = await verifyLogin(server, challenge.challengeId, deviceId, state.method, code);
      finished.current = true;
      await onSignedIn(session);
    } catch (error) {
      if (finished.current) return;
      setCode('');
      setState(current => afterCodeError(current, error));
    } finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true);
    try { const answer = await resendLoginCode(server, challenge.challengeId, deviceId); setState(current => afterResend(current, Date.now(), answer)); }
    catch (error) { setState(current => afterResendError(current, Date.now(), error)); }
    finally { setBusy(false); }
  }
  function pick(method: LoginMethod) { setCode(''); setState(current => chooseMethod(current, method)); }

  const resendIn = resendSecondsLeft(state, now);
  const others = challenge.methods.filter(method => method !== state.method);
  return <KeyboardAvoidingView style={s.auth} behavior="padding">
    <ThemeStatusBar />
    <ScrollView contentContainerStyle={[s.content, webForm, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 28 }]} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={s.title}>Подтвердите вход</Text>
      <Text style={s.lead}>Вы входите с нового устройства. Чтобы никто не вошёл в ваш аккаунт только по паролю, подтвердите, что это вы.</Text>
      {state.ended ? <>
        <Text testID="verify-ended" accessibilityLiveRegion="assertive" style={blockStyles.error}>{state.error}</Text>
        <Button testID="verify-start-over" title="Войти заново" large onPress={onStartOver} />
      </> : <>
        <Text style={s.method}>{METHOD_LABELS[state.method]}</Text>
        {state.method === 'app' ? <>
          {state.waiting ? <>
            {challenge.matchNumber ? <>
              <Text style={s.lead}>Откройте TKDapp на устройстве, где вы уже вошли, и нажмите там это число:</Text>
              <Text testID="verify-match-number" accessibilityLabel={`Число ${challenge.matchNumber}`} style={s.matchNumber}>{challenge.matchNumber}</Text>
            </> : null}
            <View style={s.waiting}>
              <ActivityIndicator color={colors.muted} />
              <Text testID="verify-waiting" style={s.lead}>{challenge.matchNumber ? 'Ждём подтверждения…'
                : 'Откройте TKDapp на устройстве, где вы уже вошли, и нажмите «Да, это я». Ждём подтверждения…'}</Text>
            </View>
          </> : <Text style={s.lead}>Ожидание отменено.</Text>}
          {state.waiting
            ? <Button testID="verify-cancel-wait" title="Отмена" kind="outline" onPress={() => setState(current => cancelWaiting(current))} />
            : <Button testID="verify-wait-again" title="Ждать подтверждения" kind="outline" onPress={() => pick('app')} />}
        </> : <>
          <Text style={s.lead}>{state.method === 'email'
            ? `Мы отправили письмо с кодом на ${challenge.emailHint || 'вашу почту'}. Код действует 10 минут.`
            : 'Откройте приложение-аутентификатор и введите 6 цифр для TKDapp.'}</Text>
          <Field testID="verify-code" label="Код из 6 цифр" value={code} onChangeText={value => setCode(cleanCode(value))} keyboardType="number-pad" maxLength={6}
            onSubmit={() => { if (!busy && codeComplete(code)) void submit(); }} />
          <Button testID="verify-submit" title={busy ? 'Проверяем…' : 'Подтвердить'} large onPress={() => void submit()} disabled={busy || !codeComplete(code)} />
          {state.method === 'email' ? <Button testID="verify-resend" title={resendIn > 0 ? `Отправить ещё раз (через ${resendIn} с)` : 'Отправить ещё раз'} kind="quiet"
            onPress={() => void resend()} disabled={busy || resendIn > 0} /> : null}
        </>}
        {state.notice ? <Text accessibilityLiveRegion="polite" style={s.notice}>{state.notice}</Text> : null}
        {state.error ? <Text testID="verify-error" accessibilityLiveRegion="assertive" style={blockStyles.error}>{state.error}</Text> : null}
        {others.length ? <Text style={s.other}>Другой способ</Text> : null}
        {others.map(method => <Button key={method} testID={`verify-method-${method}`} title={METHOD_LABELS[method]} kind="outline" onPress={() => pick(method)} disabled={busy} />)}
        <Button title="Войти заново" kind="quiet" onPress={onStartOver} disabled={busy} />
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const useStyles = makeStyles(({ colors }) => ({
  auth: { flex: 1, backgroundColor: colors.page },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 6 },
  title: { color: colors.ink, fontSize: 30, lineHeight: 36, fontWeight: '800' },
  lead: { color: colors.muted, fontSize: type.body, lineHeight: 23, marginBottom: 8 },
  method: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginTop: 8 },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  matchNumber: { color: colors.ink, fontSize: 56, lineHeight: 64, fontWeight: '900', textAlign: 'center', fontVariant: ['tabular-nums'], marginVertical: 8 },
  notice: { color: colors.ink, fontSize: type.body, lineHeight: 22, marginVertical: 6 },
  other: { color: colors.muted, fontSize: type.small, fontWeight: '700', marginTop: 16 },
}));
