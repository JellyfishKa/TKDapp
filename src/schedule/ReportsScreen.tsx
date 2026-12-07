import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { foregroundOn, readableAccent } from '../theme';
import { makeStyles, radius, ScreenHeader, space, touch, type, useUiTheme } from '../ui';
import { Collections, Role } from '../types';
import { GroupReport, LessonLine, buildMonthReport, monthKey, monthLabel, reportMonths, reportText, shiftMonth, reportLessonWhen } from './reports';
import { XlsxReport, reportClubs, reportGroups, xlsxProblemText, xlsxReportLabel, xlsxReportPath } from './excelReports';
import { shareXlsx } from '../reports';
import { shareText } from '../shareText';
import { withSession } from '../EventTools';
import { FEATURE_OFF_TEXT, featureOn } from '../license';
import { useLicense } from '../licenseContext';

export type ReportsScreenProps = {
  collections: Collections;
  role: Role;
  staffId: string | number;
  accent: string;
  onBack: () => void;
  onOpenLesson?: (groupId: string, lessonId: string) => void;
};

const showPercent = (value: number | null) => value === null ? '—' : `${value}%`;

/** «пн 14.10 18:00» */
const lessonWhen = reportLessonWhen;
function lessonStatus(lesson: LessonLine): string {
  if (lesson.cancelled) return [lesson.cancelledLabel, lesson.cancelReason].filter(Boolean).join(' · ');
  if (lesson.confirmed) return lesson.conductedByName ? `Провёл: ${lesson.conductedByName}` : 'Проведено';
  if (lesson.held) return 'Есть посещения, тренер не подтвердил проведение';
  return lesson.past ? 'Проведение не подтверждено' : 'Впереди';
}

export function ReportsScreen({ collections, role, staffId, accent, onBack, onOpenLesson }: ReportsScreenProps) {
  const s = useStyles();
  const coach = role === 'coach';
  const months = useMemo(() => reportMonths(collections), [collections]);
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [view, setView] = useState<'groups' | 'coaches'>('groups');
  const [groupDetailTab, setGroupDetailTab] = useState<'lessons' | 'athletes'>('lessons');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState('');
  const [openAthlete, setOpenAthlete] = useState('');
  const [shareError, setShareError] = useState('');
  const [shareNote, setShareNote] = useState('');
  const [shareMonth, setShareMonth] = useState('');
  // undefined = still choosing; null = explicitly chose all accessible groups.
  const [shareGroup, setShareGroup] = useState<string | null | undefined>(undefined);
  const [includeNames, setIncludeNames] = useState(false);
  // «Скачать в Excel»: club / group filters ('' = all) and the report being prepared.
  const [clubId, setClubId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [xlsxBusy, setXlsxBusy] = useState<XlsxReport | ''>('');
  const [xlsxError, setXlsxError] = useState('');
  const clubs = useMemo(() => reportClubs(collections), [collections]);
  const groups = useMemo(() => reportGroups(collections, clubId), [collections, clubId]);
  const report = useMemo(() => buildMonthReport(collections, month, { substitutionsKnown: !coach, onlyStaffId: coach ? staffId : undefined }), [collections, month, coach, staffId]);
  const sharing = shareMonth === month;
  const preview = useMemo(() => sharing && report.groups.length && shareGroup !== undefined
    ? reportText(report, { groupId: shareGroup ?? undefined, includeNames }) : '', [sharing, report, shareGroup, includeNames]);
  const { colors } = useUiTheme();
  const link = readableAccent(accent, colors);
  const onAccent = foregroundOn(accent);
  const newest = months[0] || monthKey(new Date());

  const chip = (key: string, title: string, chosen: boolean, onPress: () => void) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: chosen }} onPress={onPress} style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }]}><Text style={[s.chipText, chosen && { color: onAccent }]}>{title}</Text></Pressable>;
  const stat = (label: string, value: string | number, warn = false) => <View style={s.stat}><Text style={[s.statValue, warn && s.warn]}>{value}</Text><Text style={s.statLabel}>{label}</Text></View>;

  function prepareShare() {
    setShareError(''); setShareNote('');
    setIncludeNames(false);
    setShareGroup(view === 'groups' && report.groups.some(group => group.groupId === openGroup) ? openGroup
      : report.groups.length === 1 ? report.groups[0].groupId : undefined);
    setShareMonth(month);
  }
  async function share() {
    if (!preview) return;
    setShareError(''); setShareNote('');
    // Web without a share sheet: the text is copied to the clipboard instead.
    try {
      if ((await shareText(preview)) === 'copied') setShareNote('Отчёт скопирован. Вставьте его в сообщение или письмо.');
      setShareMonth('');
    }
    catch { setShareError('Не удалось открыть отправку. Попробуйте ещё раз.'); }
  }

  async function downloadExcel(kind: XlsxReport) {
    if (xlsxBusy) return;
    setXlsxBusy(kind); setXlsxError('');
    try { await withSession((base, token) => shareXlsx(base, token, xlsxReportPath(kind, { month, clubId, groupId }), xlsxReportLabel(kind, month))); }
    catch (error) { setXlsxError(xlsxProblemText(error)); }
    finally { setXlsxBusy(''); }
  }
  // 0.8.0: Excel reports are a feature of the individual tariff; the buttons stay visible but disabled when it is off.
  const excelOn = featureOn(useLicense().license, 'excelReports');
  const excelButton = (kind: XlsxReport, title: string) => <Pressable key={kind} testID={`report-xlsx-${kind}`} accessibilityRole="button"
    accessibilityState={{ disabled: !excelOn || !!xlsxBusy }}
    accessibilityHint={excelOn ? 'Файл Excel готовит сервер. Нужен интернет.' : FEATURE_OFF_TEXT} disabled={!excelOn || !!xlsxBusy} onPress={() => void downloadExcel(kind)}
    style={[s.button, s.outline, { borderColor: accent }, ((!!xlsxBusy && xlsxBusy !== kind) || !excelOn) && s.disabled]}>
    <Text style={[s.buttonText, { color: link }]}>{xlsxBusy === kind ? 'Готовим файл…' : title}</Text>
  </Pressable>;

  function group(item: GroupReport) {
    const open = openGroup === item.groupId;
    return <View key={item.groupId} style={s.card}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpenGroup(open ? '' : item.groupId)} style={s.cardHead}>
        <Text style={s.name}>{item.groupName}</Text>
        <Text style={s.help}>{item.hallName}{item.coachNames.length ? ` · ${item.coachNames.join(', ')}` : ' · тренер не назначен'}</Text>
      </Pressable>
      <View style={s.stats}>
        {stat('по плану', item.planned)}
        {stat('проведено', item.held)}
        {stat('не подтверждено', item.unmarked, item.unmarked > 0)}
        {item.cancelled ? stat('отменено', item.cancelled) : null}
        {report.substitutionsKnown ? stat('замен', item.substitutions) : null}
        {stat('посещаемость', showPercent(item.percent))}
        {item.guests ? stat('гости', item.guests) : null}
      </View>
      {item.individual ? <Text style={s.help}>Индивидуальных занятий: {item.individual}</Text> : null}
      <Pressable accessibilityRole="button" onPress={() => setOpenGroup(open ? '' : item.groupId)} style={s.toggle}><Text style={[s.toggleText, { color: link }]}>{open ? 'Свернуть' : 'Спортсмены и занятия'}</Text></Pressable>
      {open ? <>
        <View style={s.row}>
          {chip('tab-lessons', `По занятиям (${item.lessons.length})`, groupDetailTab === 'lessons', () => setGroupDetailTab('lessons'))}
          {chip('tab-athletes', `По спортсменам (${item.athletes.length})`, groupDetailTab === 'athletes', () => setGroupDetailTab('athletes'))}
        </View>
        {groupDetailTab === 'athletes' ? (item.athletes.length ? item.athletes.map(athlete => {
          const key = `${item.groupId}:${athlete.athleteId}`;
          const expanded = openAthlete === key;
          return <View key={athlete.athleteId}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setOpenAthlete(expanded ? '' : key)} style={s.lineRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.body}>{athlete.name}</Text>
                <Text style={s.help}>Был: {athlete.attended} · не был: {athlete.absent} · нет отметки: {athlete.unmarked}</Text>
                <Text style={s.help}>{athlete.attended} из {athlete.expected} ожидаемых · {showPercent(athlete.percent)}{athlete.guestVisits ? ` · гостем: ${athlete.guestVisits}` : ''}</Text>
              </View>
              <Text style={[s.toggleText, { color: link }]}>{expanded ? 'Свернуть' : 'По датам'}</Text>
            </Pressable>
            {expanded ? athlete.visits.map(visit => <Text key={visit.lessonId} style={s.help}>{lessonWhen(visit.startsAt)} · {visit.status === 'present' ? 'был' : visit.status === 'absent' ? 'не был' : 'нет отметки'}</Text>) : null}
          </View>;
        }) : <Text style={s.help}>Отметок посещения в этом месяце нет.</Text>) : null}
        {groupDetailTab === 'lessons' ? (item.lessons.length ? item.lessons.map(lesson => <View key={lesson.lessonId} style={s.lineRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.body}>{lessonWhen(lesson.startsAt)}</Text>
            <Text style={[s.help, lesson.past && !lesson.cancelled && !lesson.confirmed && s.warn]}>{lessonStatus(lesson)}{lesson.counted ? ` · пришли ${lesson.present} из ${lesson.expected} · не были ${lesson.absent} · нет отметки: ${lesson.unmarked}` : ''}{lesson.guests ? ` · гости: ${lesson.guests}` : ''}</Text>
            {lesson.presentNames.length ? <Text style={s.help}>Были: {lesson.presentNames.join(', ')}</Text> : null}
            {lesson.absentNames.length ? <Text style={s.help}>Не были: {lesson.absentNames.join(', ')}</Text> : null}
            {lesson.unmarkedNames.length ? <Text style={s.help}>Нет отметки: {lesson.unmarkedNames.join(', ')}</Text> : null}
          </View>
          <View style={s.lessonRight}>
            {lesson.substitution ? <Text style={s.badge}>Замена</Text> : null}
            {onOpenLesson ? <Pressable testID={`report-open-lesson-${lesson.lessonId}`} accessibilityRole="button" accessibilityLabel={`Открыть занятие ${lessonWhen(lesson.startsAt)}`} onPress={() => onOpenLesson(item.groupId, lesson.lessonId)} style={s.openBtn}>
              <Text style={[s.openBtnText, { color: link }]}>Открыть</Text>
            </Pressable> : null}
          </View>
        </View>) : <Text style={s.help}>Групповых занятий в этом месяце нет.</Text>) : null}
      </> : null}
    </View>;
  }

  return <ScrollView contentContainerStyle={s.page}>
    <ScreenHeader title="Отчёты" purpose={coach ? 'Ваши группы за месяц: сколько занятий прошло и кто приходил.' : 'Занятия за месяц по группам и тренерам: что проведено, кто провёл, кто приходил.'} onBack={onBack} />

    <View style={s.monthRow}>
      <Pressable accessibilityRole="button" accessibilityLabel="Предыдущий месяц" onPress={() => setMonth(shiftMonth(month, -1))} style={[s.arrow, { borderColor: link }]}><Text style={[s.arrowText, { color: link }]}>‹</Text></Pressable>
      <Text style={s.month}>{monthLabel(month)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Следующий месяц" disabled={month >= newest} onPress={() => setMonth(shiftMonth(month, 1))} style={[s.arrow, { borderColor: link }, month >= newest && s.disabled]}><Text style={[s.arrowText, { color: link }]}>›</Text></Pressable>
    </View>
    {months.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chips}>{months.map(item => chip(item, monthLabel(item), item === month, () => setMonth(item)))}</ScrollView> : null}

    <View style={s.summary}>
      <View style={s.stats}>
        {stat('по плану', report.totals.planned)}
        {stat('проведено', report.totals.held)}
        {stat('не подтверждено', report.totals.unmarked, report.totals.unmarked > 0)}
        {report.totals.cancelled ? stat('отменено', report.totals.cancelled) : null}
        {report.substitutionsKnown ? stat('замен', report.totals.substitutions) : null}
        {stat('посещаемость', showPercent(report.totals.percent))}
        {report.totals.guests ? stat('гости', report.totals.guests) : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: rulesOpen }} onPress={() => setRulesOpen(!rulesOpen)} style={s.rulesToggle}>
        <Text style={[s.rulesToggleText, { color: link }]}>{rulesOpen ? 'Скрыть правила подсчёта' : 'Как считается отчёт?'}</Text>
      </Pressable>
      {rulesOpen ? <Text style={s.help}>Даты указаны по московскому времени. «Не подтверждено» — время занятия наступило, но тренер не подтвердил проведение. Посещаемость — доля посещений от ожидаемых; незаполненные отметки показаны отдельно. {report.substitutionsKnown ? '«Замена» — занятие провёл тренер, у которого нет доступа к этой группе.' : ''}{report.totals.cancelled ? ' Непроведённые и отменённые занятия показаны в списке и не входят в план и посещаемость.' : ''}{report.totals.guests ? ' Гости — спортсмены других групп: считаются отдельно и не входят в посещаемость группы.' : ''}</Text> : null}
    </View>

    <View style={s.row}>{chip('groups', 'По группам', view === 'groups', () => setView('groups'))}{chip('coaches', 'По тренерам', view === 'coaches', () => setView('coaches'))}</View>

    {view === 'groups' ? (report.groups.length ? report.groups.map(group)
      : <View style={s.empty}><Text style={s.name}>За {monthLabel(month)} занятий нет</Text><Text style={s.help}>Выберите другой месяц или добавьте расписание группы — занятия появятся после обновления данных.</Text></View>) : null}

    {view === 'coaches' ? (report.coaches.length ? report.coaches.map(item => <View key={item.staffId} style={s.card}>
      <Text style={s.name}>{item.name}</Text>
      <Text style={s.help}>Своих групп: {item.groupIds.length}</Text>
      <View style={s.stats}>
        {stat('провёл', item.conducted)}
        {report.substitutionsKnown ? stat('из них замен', item.substitutions) : null}
        {stat('по плану в своих группах', item.planned)}
        {stat('без отметки', item.unmarked, item.unmarked > 0)}
      </View>
    </View>) : <View style={s.empty}><Text style={s.name}>Нет данных о тренерах</Text><Text style={s.help}>Назначьте тренеров группам в «Ещё → Тренеры и доступ».</Text></View>) : null}

    {!sharing && report.groups.length > 0 ? <Pressable accessibilityRole="button" onPress={prepareShare} style={[s.button, { backgroundColor: accent }]}><Text style={[s.buttonText, { color: onAccent }]}>Поделиться отчётом</Text></Pressable> : null}
    {sharing ? <View style={s.card}>
      <Text accessibilityRole="header" style={s.name}>Текстовый отчёт за {monthLabel(month)}</Text>
      <Text style={s.label}>Какие группы включить?</Text>
      <View style={s.row}>
        {report.groups.map(group => chip(group.groupId, [group.hallName, group.groupName].filter(Boolean).join(' · '), shareGroup === group.groupId, () => setShareGroup(group.groupId)))}
        {report.groups.length > 1 ? chip('all-groups', 'Все доступные группы', shareGroup === null, () => setShareGroup(null)) : null}
      </View>
      <Text style={s.label}>Содержание</Text>
      <View style={s.row}>
        {chip('summary', 'Сводка без фамилий', !includeNames, () => setIncludeNames(false))}
        {chip('named', 'Посещения с фамилиями', includeNames, () => setIncludeNames(true))}
      </View>
      {preview ? <>
        <Text accessibilityRole="header" style={s.label}>Предпросмотр</Text>
        <ScrollView nestedScrollEnabled style={s.preview}><Text selectable style={s.body}>{preview}</Text></ScrollView>
        <Text style={s.help}>Откроется выбор получателя. В браузере без отправки текст скопируется в буфер обмена.</Text>
        <Pressable accessibilityRole="button" onPress={() => void share()} style={[s.button, { backgroundColor: accent }]}><Text style={[s.buttonText, { color: onAccent }]}>Отправить или скопировать</Text></Pressable>
      </> : <Text style={s.help}>Выберите группу для предпросмотра.</Text>}
      <Pressable accessibilityRole="button" onPress={() => { setShareMonth(''); setShareError(''); }} style={[s.button, s.outline, { borderColor: link }]}><Text style={[s.buttonText, { color: link }]}>Отмена</Text></Pressable>
    </View> : null}
    {shareError ? <Text style={s.error}>{shareError}</Text> : null}
    {shareNote ? <Text style={s.help}>{shareNote}</Text> : null}

    <Text style={s.label}>Скачать в Excel</Text>
    <Text style={s.help}>Таблицу готовит сервер, нужен интернет. Месяц — {monthLabel(month)}{groups.length > 1 ? '; группа учитывается только в посещаемости' : ''}.</Text>
    {clubs.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chips}>
      {chip('club-all', 'Все клубы', !clubId, () => { setClubId(''); setGroupId(''); })}
      {clubs.map(club => chip(`club-${club.id}`, club.name, clubId === club.id, () => { setClubId(club.id); setGroupId(''); }))}
    </ScrollView> : null}
    {groups.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chips}>
      {chip('group-all', 'Все группы', !groupId, () => setGroupId(''))}
      {groups.map(item => chip(`group-${item.id}`, item.name, groupId === item.id, () => setGroupId(item.id)))}
    </ScrollView> : null}
    {excelButton('attendance', `Посещаемость за ${monthLabel(month)}`)}
    {excelButton('payments', `Оплаты и долги за ${monthLabel(month)}`)}
    {excelButton('year', `Сводка за ${month.slice(0, 4)} год`)}
    {!excelOn ? <Text testID="report-xlsx-license" style={s.help}>{FEATURE_OFF_TEXT}. Отчёт в приложении выше доступен всегда.</Text> : null}
    {xlsxError ? <Text style={s.error}>{xlsxError}</Text> : null}
  </ScrollView>;
}

const useStyles = makeStyles(({ colors }) => ({
  page: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 48 },
  label: { color: colors.ink, fontSize: type.body, fontWeight: '700', marginTop: 14, marginBottom: 4 },
  body: { color: colors.ink, fontSize: type.body, lineHeight: 22 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20 },
  preview: { maxHeight: 300, marginVertical: 8, backgroundColor: colors.page, padding: 10, borderRadius: radius.s },
  warn: { color: colors.danger },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  arrow: { width: touch, height: touch, borderRadius: radius.pill, borderWidth: 1.5, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 24, fontWeight: '800', marginTop: -2 },
  month: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.title, fontWeight: '800' },
  disabled: { opacity: .35 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 },
  chips: { marginVertical: 8, flexGrow: 0 },
  chip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16, marginRight: 8 },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  summary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.l, padding: space.l, marginTop: 10 },
  rulesToggle: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start', marginTop: 4 },
  rulesToggleText: { fontSize: type.small, fontWeight: '700' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginVertical: 8 },
  stat: { minWidth: 72 },
  statValue: { color: colors.ink, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { color: colors.muted, fontSize: type.small },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.l, padding: space.l, marginTop: 10, backgroundColor: colors.card },
  cardHead: { minHeight: touch, justifyContent: 'center' },
  name: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  toggle: { minHeight: touch, justifyContent: 'center' },
  toggleText: { fontSize: type.body, fontWeight: '700' },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: touch, borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 8 },
  lessonRight: { alignItems: 'flex-end', gap: 6 },
  openBtn: { minHeight: 36, paddingHorizontal: 10, borderRadius: radius.s, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.page, justifyContent: 'center' },
  openBtnText: { fontSize: type.small, fontWeight: '700' },
  badge: { backgroundColor: colors.warningBg, color: colors.warning, fontSize: type.caption, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, overflow: 'hidden' },
  empty: { backgroundColor: colors.card, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: radius.m, padding: 18, marginTop: 12 },
  button: { minHeight: 52, borderRadius: radius.m, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, marginTop: 20, marginBottom: 6 },
  buttonText: { fontSize: type.body, fontWeight: '800' },
  outline: { backgroundColor: colors.card, borderWidth: 1.5, marginTop: 8 },
  error: { backgroundColor: colors.dangerBg, color: colors.danger, fontSize: type.body, padding: 12, borderRadius: radius.s, marginTop: 10 },
}));
