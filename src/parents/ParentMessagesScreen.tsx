import React from 'react';
import { Text, View } from 'react-native';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { asText, Collections } from '../types';
import { Button, Card, Empty, makeStyles, Notice, ScreenHeader, type } from '../ui';
import { dateTime } from '../ui/format';
import { buildMessageRead, parentMessageRows } from './parentMessages';

type Props = { collections: Collections; accent: string; onCommand: OnCommand; onBack: () => void };

/**
 * 0.9.0 «Сообщения родителей»: what linked parents wrote to the VK bot about the children of your groups, the last
 * 90 days. The coach answers the parent himself; «Прочитано» only marks the message for the other coaches.
 */
export function ParentMessagesScreen({ collections, accent, onCommand, onBack }: Props) {
  const s = useStyles();
  const runner = useCommandRunner(onCommand);
  const rows = parentMessageRows(collections);
  return <View>
    <ScreenHeader title="Сообщения родителей" purpose="Родитель написал в VK — ответьте ему сами: позвоните или напишите." onBack={onBack} />
    {runner.error ? <Notice tone="error" title="Не получилось" detail={runner.error} /> : null}
    {!rows.length ? <Empty title="Сообщений нет" detail="Когда родитель напишет боту, сообщение появится здесь." /> : null}
    {rows.map(({ message, title, unread }) => <Card key={asText(message.id)}>
      <Text style={s.name}>{title}</Text>
      <Text style={s.text}>{asText(message.text)}</Text>
      <Text style={s.small}>{dateTime(message.createdAt ?? message.created_at)}</Text>
      {unread
        ? <Button testID={`parent-message-read-${message.id}`} title="Прочитано" kind="outline" accent={accent} disabled={runner.busy}
          onPress={() => void runner.run([buildMessageRead(message)])} />
        : <Text style={s.small}>{['Прочитано', asText(message.readByName ?? message.read_by_name), dateTime(message.readAt ?? message.read_at)].filter(Boolean).join(', ')}</Text>}
    </Card>)}
    {rows.length ? <Text style={s.help}>Если родитель пишет, что ребёнок не поедет на турнир, уберите его из заявки сами.</Text> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  name: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  text: { color: colors.ink, fontSize: type.body, lineHeight: 22, marginTop: 4 },
  small: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 2 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 12 },
}));
