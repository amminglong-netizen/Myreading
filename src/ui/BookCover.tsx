import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { coverUri } from '../storage/files';
import { SERIF } from './theme';

const PALETTE = [
  ['#7A4A2A', '#F3E3CC'],
  ['#2F4858', '#DCE8EC'],
  ['#5B3A55', '#F0DFEA'],
  ['#3D5A3A', '#E1ECD9'],
  ['#6B2E2E', '#F2DADA'],
  ['#4A4A6A', '#E2E2F0'],
  ['#7C6A2E', '#F3EDD3'],
  ['#2E5E5A', '#D8EEEA'],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
}

/** Shows the PDF's first page, or a generated typographic cover. */
export function BookCover({ title, author, coverPath, width, format }: { title: string; author?: string | null; coverPath?: string | null; width: number; format?: string }) {
  const height = Math.round(width * 1.5);
  const uri = coverUri(coverPath ?? null);
  const [bg, fg] = PALETTE[hash(title) % PALETTE.length];
  return (
    <View style={[styles.wrap, { width, height }]}>
      {uri ? (
        <Image source={{ uri }} style={{ width, height }} contentFit="cover" transition={150} />
      ) : (
        <View style={[styles.generated, { backgroundColor: bg }]}>
          <View style={[styles.rule, { backgroundColor: fg }]} />
          <Text numberOfLines={5} style={[styles.title, { color: fg, fontSize: Math.max(11, width / 8.5) }]}>
            {title}
          </Text>
          {author ? (
            <Text numberOfLines={2} style={[styles.author, { color: fg, fontSize: Math.max(9, width / 13) }]}>
              {author}
            </Text>
          ) : null}
          {format ? <Text style={[styles.format, { color: fg }]}>{format.toUpperCase()}</Text> : null}
        </View>
      )}
      <View style={styles.spine} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 6,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
    backgroundColor: '#ddd',
  },
  generated: { flex: 1, padding: 10, justifyContent: 'center' },
  rule: { width: 22, height: 2, marginBottom: 8, opacity: 0.8 },
  title: { fontFamily: SERIF, fontWeight: '600', lineHeight: undefined },
  author: { marginTop: 6, opacity: 0.85 },
  format: { position: 'absolute', bottom: 8, right: 10, fontSize: 9, fontWeight: '700', letterSpacing: 1, opacity: 0.7 },
  spine: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: 'rgba(0,0,0,0.12)' },
});
