import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { installedVersion } from './appUpdate';
import { readLastError } from './errorReporting';
import { readSyncStats, type AppData, type SyncStats } from './sync';
import { unsentCount } from './screens/model';
import { Card, makeStyles, ScreenHeader, Section, dateTime, space, type } from './ui';

/** «Ещё → О приложении» (0.8.0): version, last successful sync and its duration, waiting changes, last error. */
export function AboutScreen({ data, server, syncing, onBack }: { data: AppData; server: string; syncing: boolean; onBack: () => void }) {
  const s = useStyles();
  const version = installedVersion();
  const [stats, setStats] = useState<SyncStats>({});
  const [lastError, setLastError] = useState<{ at: string; message: string } | null>(null);
  // Re-read after every sync (the data object changes) so the times stay current while the screen is open.
  useEffect(() => {
    let alive = true;
    void Promise.all([readSyncStats(), readLastError()]).then(([nextStats, nextError]) => { if (alive) { setStats(nextStats); setLastError(nextError); } });
    return () => { alive = false; };
  }, [data, syncing]);
  const seconds = typeof stats.durationMs === 'number' ? `${(stats.durationMs / 1000).toFixed(1).replace('.', ',')} с` : '';
  const syncError = stats.lastErrorAt && (!stats.lastSuccessAt || stats.lastErrorAt > stats.lastSuccessAt) ? stats : null;
  return <>
    <ScreenHeader title="О приложении" purpose="Сведения для поддержки: версия, синхронизация и последние ошибки." onBack={onBack} />
    <Card>
      <Line label="Версия" value={`${version.versionName} (код ${version.versionCode})`} />
      <Line label="Сервер" value={server || '—'} />
      <Text testID="about-last-sync" style={s.value}>{stats.lastSuccessAt
        ? `Последняя синхронизация: ${dateTime(stats.lastSuccessAt)}${seconds ? `, заняла ${seconds}` : ''}`
        : 'Синхронизации ещё не было'}</Text>
      <Line label="Ждут отправки" value={String(unsentCount(data))} testID="about-pending" />
      <Line label="Требуют решения" value={String(data.conflicts.length)} />
    </Card>
    <Section title="Последние ошибки">
      <Card>
        <Line label="Синхронизация" value={syncError ? `${dateTime(syncError.lastErrorAt)}: ${syncError.lastError || 'ошибка'}` : 'нет'} testID="about-last-sync-error" />
        <Line label="Приложение" value={lastError ? `${dateTime(lastError.at)}: ${lastError.message}` : 'нет'} testID="about-last-error" />
      </Card>
    </Section>
  </>;
}

function Line({ label, value, testID }: { label: string; value: string; testID?: string }) {
  const s = useStyles();
  return <Text testID={testID} style={s.value} selectable><Text style={s.label}>{`${label}: `}</Text>{value}</Text>;
}

const useStyles = makeStyles(({ colors }) => ({
  label: { color: colors.muted, fontWeight: '700' },
  value: { color: colors.ink, fontSize: type.small, lineHeight: 20, marginVertical: space.xs },
}));
