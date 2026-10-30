import React, { useEffect, useRef, useState } from 'react';
import { Modal, Text, View } from 'react-native';
import { decideLoginRequest, listLoginRequests } from '../api';
import { describeProblem } from '../errors';
import { Button, makeStyles, radius, type } from '../ui';
import { showAlert } from '../ui/dialog';
import { DENIED_ADVICE, LoginRequest, MATCH_HINT, nextLoginRequest, requestDetails, requestText } from './loginRequests';
import { callWithSession } from './session';

/**
 * 0.8.7: «Вход в ваш аккаунт с нового устройства: … Это вы?» on a trusted device. App bumps `checkKey` on start,
 * on return to the app and after each sync; one prompt at a time, an answered or closed request is not shown again.
 */
export function LoginRequestPrompt({ checkKey }: { checkKey: number }) {
  const s = useStyles();
  const [request, setRequest] = useState<LoginRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const dismissed = useRef(new Set<string>());
  const showing = useRef<string | null>(null);
  const checking = useRef(false);

  useEffect(() => {
    if (checking.current || showing.current) return;
    checking.current = true;
    callWithSession((base, token) => listLoginRequests(base, token))
      .then(requests => {
        const next = nextLoginRequest(requests, dismissed.current, showing.current, Date.now());
        if (next) { showing.current = next.id; setRequest(next); }
      })
      // Offline or an older server: no prompt; the next check asks again.
      .catch(() => undefined)
      .finally(() => { checking.current = false; });
  }, [checkKey]);

  function close() { if (request) dismissed.current.add(request.id); showing.current = null; setRequest(null); }
  /** `matchNumber`: the number picked from the three (number matching); omitted for an older server without it. */
  async function decide(decision: 'approve' | 'deny', matchNumber?: number) {
    if (!request) return;
    setBusy(true);
    try {
      await callWithSession((base, token) => decideLoginRequest(base, token, request.id, decision, matchNumber));
      close();
      if (decision === 'deny') showAlert('Вход отклонён', DENIED_ADVICE);
    } catch (error) {
      const e = error as { status?: number; body?: { status?: unknown } } | null;
      close();
      if (e?.status === 400 && e.body?.status === 'denied') showAlert('Неверное число', `Вход отклонён: выбрано не то число, что на новом устройстве. ${DENIED_ADVICE}`);
      else showAlert('Не получилось', e?.status === 404 ? 'Запрос входа уже истёк или на него ответили на другом устройстве.' : describeProblem(error).message);
    } finally { setBusy(false); }
  }

  const details = request ? requestDetails(request) : '';
  const numbers = request?.matchOptions || [];
  return <Modal visible={!!request} transparent animationType="fade" onRequestClose={close}>
    <View style={s.backdrop}>
      <View style={s.card} accessibilityViewIsModal>
        <Text accessibilityRole="header" style={s.title}>Подтверждение входа</Text>
        <Text testID="login-request-text" style={s.text}>{request ? requestText(request) : ''}</Text>
        {details ? <Text testID="login-request-details" style={s.details}>{details}</Text> : null}
        {numbers.length ? <>
          <Text style={s.text}>{MATCH_HINT}</Text>
          <View style={s.numbers}>
            {numbers.map(n => <View key={n} style={s.number}>
              <Button testID={`login-request-number-${n}`} title={String(n)} large accessibilityLabel={`Число ${n}`} onPress={() => void decide('approve', n)} disabled={busy} />
            </View>)}
          </View>
        </> : <Button testID="login-request-approve" title="Да, это я" large onPress={() => void decide('approve')} disabled={busy} />}
        <Button testID="login-request-deny" title="Нет, это не я" kind="danger" onPress={() => void decide('deny')} disabled={busy} />
        <Button title="Решить позже" kind="quiet" onPress={close} disabled={busy} />
      </View>
    </View>
  </Modal>;
}

const useStyles = makeStyles(({ colors }) => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 440, backgroundColor: colors.card, borderRadius: radius.l, padding: 20, gap: 8 },
  title: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  text: { color: colors.ink, fontSize: type.body, lineHeight: 23, marginBottom: 8 },
  details: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: -4, marginBottom: 8 },
  numbers: { flexDirection: 'row', gap: 8 },
  number: { flex: 1 },
}));
