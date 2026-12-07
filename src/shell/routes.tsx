import React from 'react';
import { KeyboardAvoidingView, ScrollView, View, ViewStyle } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { AboutScreen } from '../AboutScreen';
import { AppVersionAdmin } from '../AppVersionAdmin';
import { AddAthleteWizard, AthleteCard, AthleteMergeScreen, DuplicatesScreen, MergePickScreen, UnassignedAthletes, pendingNewAthletes } from '../athletes';
import { DistributionScreen } from '../athletes/DistributionScreen';
import { mergeOutcome } from '../athletes/mergeRules';
import { stackAfterMerge } from '../athletes/mergeView';
import { ClientErrorsScreen } from '../ClientErrorsScreen';
import { describeProblem } from '../errors';
import { ApplicationScreen } from '../events/ApplicationScreen';
import { EntryEditorScreen } from '../events/EntryEditorScreen';
import { EventScreen } from '../events/EventScreen';
import { FederationApplicationScreen } from '../events/FederationApplicationScreen';
import { ResultsScreen } from '../events/ResultsScreen';
import { saveProfile } from '../local';
import type { Navigation, Route } from '../navigation';
import { PriceListScreen } from '../prices/PriceListScreen';
import { DebtRemindersScreen } from '../parents/DebtRemindersScreen';
import { ParentMessagesScreen } from '../parents/ParentMessagesScreen';
import { AthleteProfileForm } from '../register/AthleteProfileForm';
import { RegisterScreen } from '../register/RegisterScreen';
import { DaysOffScreen } from '../schedule/DaysOffScreen';
import { ReportsScreen } from '../schedule/ReportsScreen';
import { AcceptPaymentScreen } from '../screens/AcceptPaymentScreen';
import { AppearanceScreen } from '../screens/AppearanceScreen';
import { AttendanceScreen } from '../screens/AttendanceScreen';
import { EquipmentSaleScreen } from '../screens/EquipmentSaleScreen';
import { LicenseScreen } from '../screens/LicenseScreen';
import { selectAttendance } from '../screens/model';
import { AccountScreen, FederationReportsScreen, SetupScreen, SyncScreen, ThemeScreen } from '../screens/MoreRoutes';
import { SecurityScreen } from '../screens/SecurityScreen';
import type { FormInit, FormKind } from '../screens/shared';
import { StaffScreen } from '../staff/StaffScreen';
import { AppData, discardConflict, retryConflict } from '../sync';
import { Entity, sameId } from '../types';
import { Appearance } from '../ui/appearance';
import { showAlert } from '../ui/dialog';
import { Ticking } from './clock';

export type AddCommand = (type: string, payload: Record<string, unknown>, entity?: Entity, onQueued?: (commandId: string) => void) => Promise<void>;

/** What the screens opened over the tabs need from the app. */
export type RouteContext = {
  data: AppData;
  nav: Navigation;
  server: string;
  accent: string;
  syncing: boolean;
  appearance: { appearance: Appearance; change: (next: Appearance) => void };
  selectedGroup: string;
  selectedLesson: string;
  selectGroup: (groupId: string) => void;
  setSelectedLesson: (lessonId: string) => void;
  setData: React.Dispatch<React.SetStateAction<AppData | null>>;
  add: AddCommand;
  openForm: (kind: FormKind, init?: FormInit) => void;
  refresh: (current: AppData, silent?: boolean) => Promise<void>;
  refreshFresh: (current: AppData) => Promise<void>;
  reload: () => Promise<void>;
  scheduleSilent: () => void;
  /** True while a sync runs (the theme waits for it before sending the new colours). */
  isSyncing: () => boolean;
  openGroupAssignment: (athlete: Entity) => void;
  changeFederation: () => void;
  signOutOfAccount: () => void;
  sendThenSignOut: () => void;
};

type RouteOf<N extends Route['name']> = Extract<Route, { name: N }>;
type RouteScreens = { [N in Route['name']]: (route: RouteOf<N>, ctx: RouteContext) => React.ReactNode };
const failed = (error: unknown) => showAlert('Не получилось', describeProblem(error).message);

const screens: RouteScreens = {
  attendance: (_route, { data, selectedGroup, selectedLesson, selectGroup, setSelectedLesson, add, openForm, nav }) => <Ticking render={() => <AttendanceScreen data={data} view={selectAttendance(data.collections, data.outbox, data.idMappings, selectedGroup, selectedLesson)}
    onSelectGroup={selectGroup} onSelectLesson={setSelectedLesson} add={add} openForm={openForm} onBack={nav.back} />} />,
  // «Отправить ещё раз» puts the change back into the queue and sends it (before, it waited for a manual sync).
  sync: (_route, { data, syncing, refresh, reload, scheduleSilent, nav }) => <SyncScreen data={data} syncing={syncing} onSync={() => void refresh(data)} onBack={nav.back}
    onRetry={c => void retryConflict(c).then(reload).then(() => scheduleSilent()).catch(failed)}
    onDiscard={c => void discardConflict(c.id).then(reload).catch(failed)} />,
  setup: (_route, { data, server, refresh, nav }) => <SetupScreen data={data} server={server} onChanged={async () => { await refresh(data); }} onBack={nav.back} />,
  theme: (_route, { data, setData, isSyncing, refresh, nav }) => <ThemeScreen data={data} onBack={nav.back} onChanged={async theme => { setData(current => current ? { ...current, federation: theme } : current); await saveProfile(theme, data.staff, data.cursor); while (isSyncing()) await new Promise(resolve => setTimeout(resolve, 100)); await refresh({ ...data, federation: theme }); }} />,
  reports: (_route, { data, accent, selectGroup, setSelectedLesson, nav }) => <ReportsScreen collections={data.collections} role={data.staff.role} staffId={data.staff.id} accent={accent} onBack={nav.back}
    onOpenLesson={(groupId, lessonId) => { selectGroup(groupId); setSelectedLesson(lessonId); nav.navigate({ name: 'attendance' }); }} />,
  federationReports: (_route, { nav }) => <FederationReportsScreen onBack={nav.back} />,
  account: (_route, { data, server, syncing, refresh, changeFederation, signOutOfAccount, sendThenSignOut, nav }) => <AccountScreen data={data} server={server} syncing={syncing} onSync={() => void refresh(data)} onSignOut={changeFederation}
    onLogout={signOutOfAccount} onSendAndLogout={sendThenSignOut} onOpenSecurity={() => nav.navigate({ name: 'security' })} onOpenAppearance={() => nav.navigate({ name: 'appearance' })} onBack={nav.back} />,
  appearance: (_route, { data, appearance, nav }) => <AppearanceScreen appearance={appearance.appearance} federation={data.federation} onChange={appearance.change} onBack={nav.back} />,
  security: (_route, { nav }) => <SecurityScreen onBack={nav.back} />,
  staff: (_route, { data, server, accent, add, refresh, nav }) => <StaffScreen base={server} role={data.staff.role} collections={data.collections} accent={accent} staffId={data.staff.id} staffName={data.staff.fullName} onCommand={(type, payload) => add(type, payload)} onChanged={async () => { await refresh(data); }} onBack={nav.back}
    pending={data.outbox.filter(command => !data.applied?.includes(command.id))} />,
  athlete: (route, { data, accent, add, openGroupAssignment, nav }) => <AthleteCard key={String(route.athleteId)} athleteId={route.athleteId} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back}
    onOpenGroupAssignment={openGroupAssignment}
    onOpenProfile={athleteId => nav.navigate({ name: 'athleteProfile', athleteId })} />,
  acceptPayment: (route, { data, add, nav }) => <AcceptPaymentScreen key={`${route.athleteId}:${route.period || ''}`} athleteId={route.athleteId} initialPeriod={route.period} collections={data.collections} role={data.staff.role} add={add} onBack={nav.back} />,
  equipmentSale: (route, { data, add, nav }) => <EquipmentSaleScreen key={String(route.athleteId ?? '')} athleteId={route.athleteId} collections={data.collections} role={data.staff.role} add={add} onBack={nav.back} />,
  addAthlete: (route, { data, accent, add, nav }) => <AddAthleteWizard collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onDone={nav.back} onCancel={nav.back} initialPointId={route.pointId} initialGroupId={route.groupId} />,
  distribution: (route, { data, accent, add, nav }) => <DistributionScreen initial={route.search === undefined ? undefined : route} collections={data.collections} staff={data.staff} accent={accent} onCommand={add} onBack={nav.back}
    pending={data.staff.role === 'coach' ? [] : pendingNewAthletes(data.outbox, data.applied)} onAthletePress={athlete => nav.navigate({ name: 'athlete', athleteId: athlete.id })} />,
  unassigned: (_route, { data, accent, add, nav }) => <UnassignedAthletes collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} pending={pendingNewAthletes(data.outbox, data.applied)} onOpenAthlete={athleteId => nav.navigate({ name: 'athlete', athleteId })} onBack={nav.back} />,
  register: (_route, { data, accent, add, nav }) => <RegisterScreen collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} staffId={data.staff.id} onBack={nav.back} />,
  athleteProfile: (route, { data, accent, add, nav }) => {
    const athlete = (data.collections.athletes || []).find(row => sameId(row.id, route.athleteId));
    return athlete ? <AthleteProfileForm key={String(route.athleteId)} athlete={athlete} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} staffId={data.staff.id} onBack={nav.back} /> : null;
  },
  // Keyed by the event: nothing typed or opened on one event's screen shows on another's (web fix 5).
  event: (route, { data, add, nav }) => <EventScreen key={String(route.eventId)} eventId={route.eventId} data={data} add={add} nav={nav} />,
  application: (route, { data, accent, add, refresh, nav }) => <ApplicationScreen key={`${String(route.eventId)}:${route.clubId || ''}:${route.part || ''}`} eventId={route.eventId} clubId={route.clubId} part={route.part} collections={data.collections} role={data.staff.role} accent={accent} onBack={nav.back}
    onOpenEntry={entryId => nav.navigate({ name: 'entryEditor', entryId })} staff={data.staff} onCommand={add} onChanged={async () => { await refresh(data); }} />,
  federationApplication: (route, { data, accent, add, nav }) => <FederationApplicationScreen key={String(route.eventId)} eventId={route.eventId} collections={data.collections} accent={accent} federationName={data.federation.name}
    staff={data.staff} onCommand={add} onBack={nav.back} onOpenClub={clubId => nav.navigate({ name: 'application', eventId: route.eventId, clubId })} />,
  entryEditor: (route, { data, accent, add, nav }) => <EntryEditorScreen key={String(route.entryId)} entryId={route.entryId} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back}
    onOpenProfile={athleteId => nav.navigate({ name: 'athleteProfile', athleteId })} />,
  results: (route, { data, accent, add, nav }) => <ResultsScreen key={String(route.eventId)} eventId={route.eventId} collections={data.collections} role={data.staff.role} staff={data.staff} accent={accent} onCommand={add} onBack={nav.back} />,
  appVersionAdmin: (_route, { server, nav }) => <AppVersionAdmin base={server} onBack={nav.back} />,
  daysOff: (_route, { data, add, nav }) => <DaysOffScreen collections={data.collections} role={data.staff.role} onCommand={add} onBack={nav.back} />,
  priceList: (_route, { data, accent, add, nav }) => <PriceListScreen collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back} />,
  debtReminders: (route, { data, accent, add, nav }) => <DebtRemindersScreen collections={data.collections} accent={accent} onCommand={add} onBack={nav.back} initialFamilyId={route.familyId} initialPeriod={route.period} />,
  parentMessages: (_route, { data, accent, add, nav }) => <ParentMessagesScreen collections={data.collections} accent={accent} onCommand={add} onBack={nav.back} />,
  duplicates: (_route, { data, accent, add, nav }) => <DuplicatesScreen collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back}
    onOpenMerge={(pairId, reviewId) => nav.navigate({ name: 'athleteMerge', pairId, reviewId })} />,
  // The merge changed the server: the snapshot is fetched again; a finished merge opens the card that stayed (stackAfterMerge).
  athleteMerge: (route, { data, accent, refreshFresh, nav }) => <AthleteMergeScreen key={`${route.pairId}:${route.reviewId || ''}`} pairId={route.pairId} reviewId={route.reviewId} accent={accent} onBack={nav.back}
    onDone={async result => {
      await refreshFresh(data);
      if (result.status === 'merged') nav.replaceStack(stack => stackAfterMerge(stack, route.pairId, result.keptId));
      else nav.back();
      showAlert('Готово', mergeOutcome(result));
    }} />,
  mergePick: (route, { data, accent, nav }) => <MergePickScreen key={String(route.athleteId)} athleteId={route.athleteId} collections={data.collections} accent={accent} onBack={nav.back}
    onPick={pairId => nav.navigate({ name: 'athleteMerge', pairId })} />,
  license: (_route, { data, nav }) => <LicenseScreen license={data.license || null} onBack={nav.back} />,
  about: (_route, { data, server, syncing, nav }) => <AboutScreen data={data} server={server} syncing={syncing} onBack={nav.back} />,
  clientErrors: (_route, { server, nav }) => <ClientErrorsScreen base={server} onBack={nav.back} />,
};

/** The screen of a route opened over the tabs. */
export function renderRoute(route: Route, ctx: RouteContext): React.ReactNode {
  const render = screens[route.name] as ((route: Route, ctx: RouteContext) => React.ReactNode) | undefined;
  return render ? render(route, ctx) : null;
}

/** Route screens that bring their own ScrollView and header; the overlay must not wrap them in another one. */
const selfScrollingRoutes = new Set<Route['name']>(['athlete', 'addAthlete', 'unassigned', 'staff', 'reports', 'attendance', 'register', 'athleteProfile', 'application', 'federationApplication', 'entryEditor', 'results', 'duplicates', 'athleteMerge', 'mergePick']);

/** The open route over the tabs, or nothing when no route is open. */
export function routeOverlay(ctx: RouteContext, insets: EdgeInsets, s: { overlay: ViewStyle; page: ViewStyle }): React.ReactNode {
  const { nav } = ctx;
  if (!nav.current) return null;
  return <KeyboardAvoidingView style={s.overlay} behavior="padding">
    {/* «padding» on Android too: with edge-to-edge the window is not resized for the keyboard. */}
    {selfScrollingRoutes.has(nav.current.name)
      ? <View key={nav.depth} style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>{renderRoute(nav.current, ctx)}</View>
      : <ScrollView key={nav.depth} style={{ flex: 1 }} contentContainerStyle={[s.page, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 32, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]} keyboardShouldPersistTaps="handled">
        {renderRoute(nav.current, ctx)}
      </ScrollView>}
  </KeyboardAvoidingView>;
}
