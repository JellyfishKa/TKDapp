import React from 'react';
import type { Navigation } from '../navigation';
import { AthletesScreen } from '../screens/AthletesScreen';
import type { EventKind } from '../events/eventList';
import { EventsScreen } from '../screens/EventsScreen';
import { MoreScreen } from '../screens/MoreScreen';
import { PaymentsScreen } from '../screens/PaymentsScreen';
import type { FormInit, FormKind } from '../screens/shared';
import { TodayScreen } from '../screens/TodayScreen';
import { AppData } from '../sync';
import { asText, Tab } from '../types';
import { id } from '../ui';
import { Ticking } from './clock';
import type { AddCommand } from './routes';

/** What the five tabs need from the app. */
export type TabContext = {
  data: AppData;
  nav: Navigation;
  server: string;
  add: AddCommand;
  openForm: (kind: FormKind, init?: FormInit) => void;
  refresh: (current: AppData, silent?: boolean) => Promise<void>;
  setTab: (tab: Tab) => void;
  setSelectedGroup: (groupId: string) => void;
  setSelectedLesson: (lessonId: string) => void;
  openAddAthlete: () => void;
  /** «Турниры | Сборы» of the events tab (an opened event is a route of its own since 0.9.1). */
  eventsKind: EventKind;
  setEventsKind: (kind: EventKind) => void;
};

/** The content of the open tab (the other four places stay empty). */
export function tabContent(tab: Tab, ctx: TabContext): React.ReactNode {
  const { data, nav, add, openForm } = ctx;
  return <>
    {tab === 'today' ? <Ticking render={() => <TodayScreen data={data}
      onMarkAttendance={card => { ctx.setSelectedGroup(asText(card.lesson.groupId)); ctx.setSelectedLesson(id(card.lesson)); nav.navigate({ name: 'attendance' }); }}
      onOpenAttendance={() => { ctx.setSelectedLesson(''); nav.navigate({ name: 'attendance' }); }}
      onReviewLesson={target => { ctx.setSelectedGroup(target.groupId); ctx.setSelectedLesson(target.lessonId); nav.navigate({ name: 'attendance' }); }}
      onOpenUnassigned={() => nav.navigate({ name: 'unassigned' })}
      onOpenSync={() => nav.navigate({ name: 'sync' })}
      onNewAthlete={ctx.openAddAthlete}
      onOpenPayments={() => ctx.setTab('payments')}
      onOpenEvents={() => ctx.setTab('events')} />} /> : null}
    {tab === 'athletes' ? <AthletesScreen data={data} onAthletePress={a => nav.navigate({ name: 'athlete', athleteId: a.id })} onAddAthlete={ctx.openAddAthlete} onOpenUnassigned={() => nav.navigate({ name: 'unassigned' })}
      onOpenDuplicates={() => nav.navigate({ name: 'duplicates' })} onOpenDistribution={() => nav.navigate({ name: 'distribution' })} /> : null}
    {tab === 'events' ? <EventsScreen data={data} openForm={openForm} kind={ctx.eventsKind} onKind={ctx.setEventsKind} /> : null}
    {tab === 'payments' ? <PaymentsScreen data={data} add={add} openForm={openForm} onChanged={async () => { await ctx.refresh(data); }} /> : null}
    {tab === 'more' ? <MoreScreen data={data} navigate={nav.navigate} server={ctx.server} /> : null}
  </>;
}
