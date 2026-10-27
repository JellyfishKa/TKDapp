import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { refreshToken } from '../api';
import { getSession, saveSession, sessionEpoch } from '../local';
import { fetchGuests } from '../guestApi';
import { filterGuestResults, GuestCandidate, guestQueryReady, guestSearchFailure, localGuestCandidates } from '../guestVisits';
import type { Collections, Entity } from '../types';
import { Button, Field, makeStyles, Notice, radius, type } from '../ui';

/** Online guest search; renews an expired token once, like the staff list and the Excel exports. */
async function searchOnline(query: string): Promise<GuestCandidate[]> {
  // 0.8.3: read before the session, so a renewal answered after «Выйти» is not written back.
  const epoch = sessionEpoch();
  const session = await getSession();
  if (!session) throw new Error('Войдите в приложение снова');
  try { return await fetchGuests(session.base, session.token, query); }
  catch (error) {
    if ((error as Error & { status?: number }).status !== 401 || !session.refreshToken) throw error;
    const renewed = await refreshToken(session.base, session.refreshToken, epoch);
    await saveSession(session.base, renewed.token, undefined, epoch);
    return fetchGuests(session.base, renewed.token, query);
  }
}

type Props = { collections: Collections; lesson: Entity; onPick: (guest: GuestCandidate) => void; onClose: () => void };

/**
 * 0.8.0 «Добавить гостя»: an athlete of any club of the federation comes to this lesson. Online the whole federation is
 * searched; without a connection the athletes already on this phone are offered.
 */
export function GuestPicker({ collections, lesson, onPick, onClose }: Props) {
  const s = useStyles();
  const [query, setQuery] = useState('');
  const [online, setOnline] = useState<GuestCandidate[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const ready = guestQueryReady(query);

  useEffect(() => {
    if (!ready) { setOnline(null); setOffline(false); setServerError(''); setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      searchOnline(query)
        .then(rows => { if (!cancelled) { setOnline(rows); setOffline(false); setServerError(''); } })
        .catch(error => {
          if (cancelled) return;
          // 0.8.1: only a network failure shows the athletes on the phone; a server answer is shown as is.
          const failure = guestSearchFailure(error);
          setOnline(null); setOffline(failure.offline); setServerError(failure.offline ? '' : failure.message);
        })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, ready]);

  const results = !ready ? [] : online ? filterGuestResults(collections, lesson, online) : offline ? localGuestCandidates(collections, lesson, query) : [];

  return <View style={s.panel}>
    <Field label="Гость: фамилия или имя" value={query} onChangeText={setQuery} placeholder="Например, Иванов" testID="guest-search-input"
      hint="Спортсмен любого клуба федерации. Введите хотя бы три буквы." />
    {offline ? <Notice tone="info" title="Нет связи с сервером" detail="Показаны только спортсмены, которые уже есть на этом устройстве." /> : null}
    {ready && loading && !results.length ? <Text style={s.help}>Ищем…</Text> : null}
    {serverError ? <Notice tone="error" title="Поиск не получился" detail={serverError} /> : null}
    {ready && !loading && !serverError && !results.length ? <Text style={s.help}>Никого не нашли. Проверьте написание фамилии.</Text> : null}
    {results.map(guest => <Pressable key={guest.id} testID={`guest-result-${guest.id}`} accessibilityRole="button"
      accessibilityLabel={`${guest.fullName}${guest.monthPaid === false ? ', месяц не оплачен' : ''}`} onPress={() => onPick(guest)}
      style={({ pressed }) => [s.result, pressed && { opacity: .8 }]}>
      <Text style={s.name}>{guest.fullName}</Text>
      <Text style={s.help}>{[guest.clubName, guest.birthYear ? `${guest.birthYear} г. р.` : ''].filter(Boolean).join(' · ') || 'Клуб не указан'}</Text>
      {guest.monthPaid === false ? <Text style={s.warn}>Месяц не оплачен — отметить можно, тренер увидит предупреждение</Text> : null}
    </Pressable>)}
    <Button title="Закрыть" kind="quiet" onPress={onClose} />
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  panel: { marginTop: 8, gap: 6 },
  result: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.m, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  help: { color: colors.muted, fontSize: type.small, marginTop: 2 },
  warn: { color: colors.warning, fontSize: type.small, fontWeight: '700', marginTop: 4 },
}));
