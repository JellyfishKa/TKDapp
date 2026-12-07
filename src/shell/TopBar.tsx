import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { ProblemInfo } from '../errors';
import { foregroundOn } from '../theme';
import { Federation } from '../types';
import { makeStyles, Notice, space, type, useUiTheme } from '../ui';
import type { SyncStatus } from './derived';

/** Federation logo and name, and the sync status chip that opens «Отправка данных». */
export function TopBar({ federation, status, insets, onOpenSync }: { federation: Federation; status: SyncStatus; insets: EdgeInsets; onOpenSync: () => void }) {
  const s = useShellStyles();
  const { accent } = useUiTheme();
  return <View style={[s.topBar, { paddingTop: insets.top + 8, paddingLeft: insets.left + 16, paddingRight: insets.right + 12 }]}>
    {federation.logoUrl ? <Image source={{ uri: federation.logoUrl }} style={s.logo} accessibilityIgnoresInvertColors /> : <View style={[s.logo, { backgroundColor: accent }]}><Text style={{ color: foregroundOn(accent), fontWeight: '800', fontSize: 12 }}>ТКД</Text></View>}
    <Text numberOfLines={1} style={s.brand}>{federation.name || 'Федерация'}</Text>
    <Pressable testID="sync-status-chip" accessibilityRole="button" accessibilityLabel={`${status.text}. Открыть отправку данных`} onPress={onOpenSync} style={({ pressed }) => [s.status, pressed && { opacity: .7 }]}>
      <View style={[s.statusDot, { backgroundColor: status.dot }]} />
      <Text style={s.statusText}>{status.text}</Text>
    </Pressable>
  </View>;
}

/** Why the last manual sync failed; the raw text is shown only under «Подробнее». */
export function SyncProblemBanner({ problem, detail, onToggleDetail, onRetry }: { problem: ProblemInfo; detail: boolean; onToggleDetail: () => void; onRetry: () => void }) {
  const s = useShellStyles();
  return <View style={{ paddingHorizontal: 12 }}>
    <Notice tone="warning" title={problem.offline ? 'Нет связи с сервером' : 'Не удалось обновить данные'}
      detail={`${problem.offline ? 'Изменения сохранены на этом устройстве и отправятся позже. Если включён VPN, проверьте его соединение.' : `${problem.message} Изменения сохранены на этом устройстве.`} Нажмите, чтобы попробовать снова.`}
      onPress={onRetry} />
    {problem.technical ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: detail }} onPress={onToggleDetail} style={s.detailToggle}>
      <Text style={s.detailToggleText}>{detail ? 'Скрыть подробности' : 'Подробнее'}</Text>
    </Pressable> : null}
    {detail ? <Text selectable style={s.detailText}>{problem.technical}</Text> : null}
  </View>;
}

export const useShellStyles = makeStyles(({ colors }) => ({
  app: { flex: 1, backgroundColor: colors.page },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10, backgroundColor: colors.page },
  logo: { width: 36, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  brand: { flex: 1, color: colors.ink, fontSize: type.body, fontWeight: '800' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  page: { paddingTop: space.s, paddingBottom: space.xxl + 8 },
  detailToggle: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 },
  detailToggleText: { color: colors.muted, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  detailText: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 4, paddingBottom: 6 },
  webColumnFramed: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.page, zIndex: 10, elevation: 20 },
}));
