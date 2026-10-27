import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { listClientErrors, type ClientErrorGroup } from './api';
import { describeProblem } from './errors';
import { getSession as getStoredSession } from './local';
import { plural } from './orgRules';
import { Button, Card, Empty, makeStyles, Notice, ScreenHeader, Section, dateTime, space, type } from './ui';

const KIND_LABELS: Record<string, string> = { crash: 'сбой экрана', error: 'ошибка', unhandled: 'необработанная ошибка', sync: 'синхронизация' };

/**
 * «Ещё → Ошибки приложения» (0.8.0, federation administrator): the last 100 reports from all phones, grouped by
 * message — how often, from how many staff members, in which versions and screens. Reports carry no personal data.
 */
export function ClientErrorsScreen({ base, onBack, getSession = getStoredSession }: { base: string; onBack: () => void; getSession?: () => Promise<{ token: string } | null> }) {
  const s = useStyles();
  const [groups, setGroups] = useState<ClientErrorGroup[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в аккаунт снова.');
      setGroups(await listClientErrors(base, session.token));
    } catch (problem) { setError(describeProblem(problem, 'Нет связи с сервером. Список ошибок доступен только с интернетом.').message); }
    finally { setBusy(false); }
  }, [base, getSession]);
  useEffect(() => { void load(); }, [load]);

  return <>
    <ScreenHeader title="Ошибки приложения" purpose="Последние 100 отчётов со всех устройств, без личных данных. Нужен интернет." onBack={onBack} />
    {error ? <Notice tone="error" title={error} /> : null}
    <Button title={busy ? 'Загружаем…' : 'Обновить'} icon="refresh" kind="outline" onPress={() => void load()} disabled={busy} testID="client-errors-refresh" />
    <Section title="По тексту ошибки" count={groups?.length}>
      {groups && !groups.length ? <Empty title="Ошибок нет" detail="Когда на устройствах что-то пойдёт не так, отчёт появится здесь." /> : null}
      {(groups || []).map((group, index) => {
        const key = `${group.kind}:${group.message}`;
        return <Card key={key}>
          <Pressable testID={`client-error-${index}`} accessibilityRole="button" accessibilityState={{ expanded: open === key }} onPress={() => setOpen(open === key ? null : key)}>
            <Text style={s.message} selectable>{group.message}</Text>
            <Text style={s.meta}>{`${KIND_LABELS[group.kind] || group.kind} · ${group.occurrences} ${plural(Number(group.occurrences) || 0, ['раз', 'раза', 'раз'])} ·отчётов ${group.reports} · сотрудников ${group.staff}`}</Text>
            <Text style={s.meta}>{`Версии: ${group.versions.join(', ') || '—'}${group.screens.length ? ` · экраны: ${group.screens.join(', ')}` : ''}`}</Text>
            <Text style={s.meta}>{`Последний раз: ${dateTime(group.last_at)}`}</Text>
          </Pressable>
          {open === key && group.stack ? <Text style={s.stack} selectable>{group.stack}</Text> : null}
        </Card>;
      })}
    </Section>
  </>;
}

const useStyles = makeStyles(({ colors }) => ({
  message: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: type.small, marginTop: space.xs },
  stack: { color: colors.muted, fontSize: type.caption, marginTop: space.s, fontFamily: 'monospace' },
}));
