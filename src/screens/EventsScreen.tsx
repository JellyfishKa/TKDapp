import React, { useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { isEventArchived } from '../events/eventArchive';
import { eventLevelLabel } from '../events/eventLevel';
import { EventKind, eventCardLine, eventDates, listEvents } from '../events/eventList';
import { FEDERATION_EVENT_LABEL, isFederationEvent } from '../events/federationEvents';
import { useNavigation } from '../navigation';
import { foregroundOn } from '../theme';
import type { AppData } from '../sync';
import { asText, Entity, entityName } from '../types';
import { Button, Empty, Icon, id, makeStyles, radius, ScreenHeader, Section, space, touch, type, useUiTheme } from '../ui';
import type { OpenForm } from './shared';

type Props = {
  data: AppData;
  openForm: OpenForm;
  /** «Турниры | Сборы»: kept by the app, so the list comes back on the same side. */
  kind: EventKind;
  onKind: (kind: EventKind) => void;
};

const KINDS: Array<{ value: EventKind; label: string }> = [{ value: 'competition', label: 'Турниры' }, { value: 'camp', label: 'Сборы' }];

/**
 * «Турниры» (0.9.1): the switch «Турниры | Сборы» and big cards, nearest start first. A card opens the event's own
 * screen (route `event`, src/events/EventScreen.tsx) with the application, draw sheet, results and «Ещё действия».
 */
export function EventsScreen({ data, openForm, kind, onKind }: Props) {
  const nav = useNavigation();
  const s = useStyles();
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const camp = kind === 'camp';
  // 0.8.5: archived events are hidden behind «Показать архив» (camps too since 0.9.1).
  const [showArchive, setShowArchive] = useState(false);
  const events = data.collections.events || [];
  const archivedCount = events.filter(event => asText(event.type) === kind && isEventArchived(event)).length;
  const list = listEvents(events, kind, showArchive && archivedCount > 0);
  const create = () => openForm(camp ? 'camp' : 'competition');

  return <View>
    <ScreenHeader title="Турниры и сборы" purpose="Нажмите на турнир или сборы, чтобы открыть заявку, лист жеребьёвки и результаты." />
    <KindSwitch value={kind} onChange={value => { setShowArchive(false); onKind(value); }} />
    <Button testID={camp ? 'camp-new' : 'competition-new'} title={camp ? 'Новые сборы' : 'Новый турнир'} icon="plus" large onPress={create} style={{ marginTop: space.m }} />

    <Section title={camp ? 'Сборы' : 'Турниры'} count={list.length || undefined}>
      {archivedCount ? <Button testID="events-archive-toggle" title={showArchive ? 'Скрыть архив' : `Показать архив (${archivedCount})`} kind="quiet"
        onPress={() => setShowArchive(value => !value)} style={{ alignSelf: 'flex-start' }} /> : null}
      {list.length ? <View style={wide ? s.grid : undefined}>{list.map(event => <View key={id(event)} style={wide ? s.gridItem : undefined}><EventCard event={event} data={data} onPress={() => nav.navigate({ name: 'event', eventId: event.id })} /></View>)}</View>
        : archivedCount ? <Empty title={camp ? 'Действующих сборов нет' : 'Действующих турниров нет'} detail={`В архиве: ${archivedCount}. Нажмите «Показать архив», чтобы посмотреть.`} />
        : camp ? <Empty title="Сборов пока нет" detail="Создайте сборы кнопкой «Новые сборы» и укажите количество мест. Место подтверждается после ответа родителя." />
        : <Empty title="Турниров пока нет" detail="Создайте турнир кнопкой «Новый турнир». Без интернета он сохранится на этом устройстве и отправится позже." />}
    </Section>
  </View>;
}

/** Two big halves «Турниры | Сборы». */
function KindSwitch({ value, onChange }: { value: EventKind; onChange: (kind: EventKind) => void }) {
  const s = useStyles();
  const { accent } = useUiTheme();
  return <View accessibilityRole="tablist" style={s.switch}>
    {KINDS.map(item => {
      const selected = item.value === value;
      return <Pressable key={item.value} testID={`events-kind-${item.value}`} accessibilityRole="tab" accessibilityState={{ selected }} aria-selected={selected}
        onPress={() => onChange(item.value)} style={[s.half, selected && { backgroundColor: accent, borderColor: accent }]}>
        <Text style={[s.halfText, selected && { color: foregroundOn(accent) }]}>{item.label}</Text>
      </Pressable>;
    })}
  </View>;
}

/** A big card: title, «дата–дата», place, the counts; archived / federation / level as a small line. */
function EventCard({ event, data, onPress }: { event: Entity; data: AppData; onPress: () => void }) {
  const s = useStyles();
  const { colors } = useUiTheme();
  const tags = [isEventArchived(event) ? 'в архиве' : '', isFederationEvent(event) && asText(event.type) !== 'camp' ? FEDERATION_EVENT_LABEL : '', eventLevelLabel(event),
    event.pendingSync === true ? 'ждёт отправки' : ''].filter(Boolean).join(' · ');
  const when = [eventDates(event), asText(event.location).trim()].filter(Boolean).join(' · ');
  const counts = eventCardLine(data.collections, event);
  return <Pressable testID={`event-card-${id(event)}`} accessibilityRole="button" accessibilityLabel={[entityName(event), when, counts, tags].filter(Boolean).join(', ')}
    accessibilityHint="Открыть" onPress={onPress} style={({ pressed }) => [s.card, pressed && { backgroundColor: colors.page }]}>
    <View style={{ flex: 1 }}>
      <Text style={s.title}>{entityName(event)}</Text>
      {when ? <Text style={s.line}>{when}</Text> : null}
      <Text style={s.counts}>{counts}</Text>
      {tags ? <Text style={s.tags}>{tags}</Text> : null}
    </View>
    <Icon name="chevron" color={colors.muted} />
  </Pressable>;
}

const useStyles = makeStyles(({ colors }) => ({
  switch: { flexDirection: 'row', gap: space.s, marginTop: space.m },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m },
  gridItem: { width: '48.5%', flexGrow: 1, minWidth: 300 },
  half: { flex: 1, minHeight: touch + 8, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.m, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  halfText: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  card: { flexDirection: 'row', alignItems: 'center', gap: space.m, borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, backgroundColor: colors.card, padding: space.l, marginVertical: 6, minHeight: 88 },
  title: { color: colors.ink, fontSize: type.title, fontWeight: '800' },
  line: { color: colors.ink, fontSize: type.body, marginTop: 4 },
  counts: { color: colors.muted, fontSize: type.body, marginTop: 2 },
  tags: { color: colors.muted, fontSize: type.small, marginTop: 2 },
}));
