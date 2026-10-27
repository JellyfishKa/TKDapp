import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { foregroundOn, readableAccent } from '../theme';
import { Icon, IconName } from './Icon';
import { tint } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

export type NavItem<K extends string> = { key: K; label: string; icon: IconName; badge?: number };

/**
 * Bottom tab bar. Each tab is ≥ 64 dp tall, label 13 sp, and the bar is lifted
 * above the Android gesture / 3-button bar by the bottom safe-area inset + 10 dp.
 */
export function BottomNav<K extends string>({ items, active, onChange }: { items: Array<NavItem<K>>; active: K; onChange: (key: K) => void }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { accent, colors } = useUiTheme();
  const activeColor = readableAccent(accent, colors);
  return <View accessibilityRole="tablist" style={[s.bar, { paddingBottom: insets.bottom + 10, paddingLeft: insets.left, paddingRight: insets.right }]}>
    {items.map(item => {
      const selected = item.key === active;
      return <Pressable
        key={item.key}
        testID={`nav-${item.key}`}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        accessibilityLabel={item.badge ? `${item.label}, требуют внимания: ${item.badge}` : item.label}
        onPress={() => onChange(item.key)}
        style={({ pressed }) => [s.item, pressed && { opacity: .7 }]}>
        <View style={[s.pill, selected && { backgroundColor: tint(accent, .16) }]}>
          <Icon name={item.icon} color={selected ? activeColor : colors.muted} size={24} />
          {item.badge ? <View style={s.badge}><Text style={[s.badgeText, { color: foregroundOn(colors.danger) }]}>{item.badge > 99 ? '99+' : item.badge}</Text></View> : null}
        </View>
        {/* Tab labels keep their size with «Крупный»: five tabs must fit side by side at phone width. */}
        <Text numberOfLines={1} style={[s.label, { fontSize: TAB_LABEL_SIZE }, selected && { color: colors.ink, fontWeight: '800' }]}>{item.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const TAB_LABEL_SIZE = 13;
const useStyles = makeStyles(({ colors }) => ({
  bar: { flexDirection: 'row', backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6, elevation: 12, shadowColor: '#15293B', shadowOpacity: .08, shadowRadius: 8, shadowOffset: { width: 0, height: -2 } },
  item: { flex: 1, minHeight: 66, alignItems: 'center', justifyContent: 'center', paddingVertical: 4 },
  pill: { width: 60, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  label: { color: colors.muted, fontWeight: '600', marginTop: 4, textAlign: 'center' },
  badge: { position: 'absolute', top: -2, right: 4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.card },
  badgeText: { fontSize: 11, fontWeight: '800' },
}));
