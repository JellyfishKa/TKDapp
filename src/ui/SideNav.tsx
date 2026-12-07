import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { foregroundOn, readableAccent } from '../theme';
import type { Federation } from '../types';
import type { SyncStatus } from '../shell/derived';
import type { NavItem } from './BottomNav';
import { Icon } from './Icon';
import { radius, space, tint, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

/**
 * Desktop sidebar navigation (used on wide web viewports >= 960px instead of BottomNav + TopBar).
 * Keeps the same nav items, testIDs, badges, and sync status trigger as the mobile chrome.
 */
export function SideNav<K extends string>({
  federation,
  status,
  items,
  active,
  onChange,
  onOpenSync,
  staffName,
  roleText,
}: {
  federation: Federation;
  status: SyncStatus;
  items: Array<NavItem<K>>;
  active: K;
  onChange: (key: K) => void;
  onOpenSync: () => void;
  staffName?: string;
  roleText?: string;
}) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  const activeColor = readableAccent(accent, colors);

  return (
    <View style={s.sidebar} accessibilityRole="tablist">
      <View style={s.brandRow}>
        {federation.logoUrl ? (
          <Image source={{ uri: federation.logoUrl }} style={s.logo} accessibilityIgnoresInvertColors />
        ) : (
          <View style={[s.logo, { backgroundColor: accent }]}>
            <Text style={{ color: foregroundOn(accent), fontWeight: '800', fontSize: 13 }}>ТКД</Text>
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={2} style={s.brand}>{federation.name || 'Федерация'}</Text>
          {staffName ? <Text numberOfLines={1} style={s.staff}>{staffName}</Text> : null}
          {roleText ? <Text numberOfLines={1} style={s.role}>{roleText}</Text> : null}
        </View>
      </View>

      <View style={s.navList}>
        {items.map(item => {
          const selected = item.key === active;
          return (
            <Pressable
              key={item.key}
              testID={`nav-${item.key}`}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={item.badge ? `${item.label}, требуют внимания: ${item.badge}` : item.label}
              onPress={() => onChange(item.key)}
              style={({ pressed }) => [
                s.item,
                selected && { backgroundColor: tint(accent, 0.14), borderColor: tint(accent, 0.28) },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Icon name={item.icon} color={selected ? activeColor : colors.muted} size={22} />
              <Text numberOfLines={1} style={[s.label, selected && { color: colors.ink, fontWeight: '800' }]}>
                {item.label}
              </Text>
              {item.badge ? (
                <View style={[s.badge, { backgroundColor: colors.danger }]}>
                  <Text style={[s.badgeText, { color: foregroundOn(colors.danger) }]}>
                    {item.badge > 99 ? '99+' : item.badge}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <Pressable
        testID="sync-status-chip"
        accessibilityRole="button"
        accessibilityLabel={`${status.text}. Открыть отправку данных`}
        onPress={onOpenSync}
        style={({ pressed }) => [s.syncCard, pressed && { opacity: 0.75 }]}
      >
        <View style={[s.statusDot, { backgroundColor: status.dot }]} />
        <Text numberOfLines={1} style={s.statusText}>{status.text}</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  sidebar: {
    width: 248,
    backgroundColor: colors.card,
    borderRightWidth: 1,
    borderRightColor: colors.line,
    paddingVertical: space.xl,
    paddingHorizontal: space.m,
    justifyContent: 'space-between',
    gap: space.l,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingHorizontal: space.xs,
    paddingBottom: space.m,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  logo: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
    color: colors.ink,
    fontSize: type.body,
    fontWeight: '800',
    lineHeight: 20,
  },
  staff: {
    color: colors.ink,
    fontSize: type.caption,
    fontWeight: '600',
    marginTop: 2,
  },
  role: {
    color: colors.muted,
    fontSize: 12,
  },
  navList: {
    flex: 1,
    gap: 4,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.m,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  label: {
    flex: 1,
    color: colors.muted,
    fontSize: type.body,
    fontWeight: '600',
  },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  syncCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.m,
    backgroundColor: colors.page,
    borderWidth: 1,
    borderColor: colors.line,
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusText: {
    flex: 1,
    color: colors.ink,
    fontSize: type.caption,
    fontWeight: '700',
  },
}));
