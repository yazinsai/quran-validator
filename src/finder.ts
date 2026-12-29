import versesData from '../data/quran-verses.min.json';
import type { QuranVerse } from './types';

/** A run of consecutive Mushaf words that a quote matches word for word. */
export interface VerseMatch {
  /** The chosen place, e.g. "2:255" or "112:1-2" */
  reference: string;
  /** Every place these words occur. More than one means the words alone don't say which verse was meant. */
  references: string[];
  /**
   * False when the words occur in several places with different vowels and neither
   * option says which was meant.
   */
  settled: boolean;
  /** The Mushaf's own words (Uthmani script), or the quote as given when it isn't settled. */
  text: string;
}

export interface VerifiedQuote {
  /** The quote in the Mushaf's words. Omissions ("...") are kept where they were. */
  text: string;
  matches: VerseMatch[];
}

export interface VerifyOptions {
  /** Claimed reference. It only picks between places where the words really occur. */
  reference?: string;
  /** Surah under discussion, used the same way. */
  surah?: number;
}

export interface CorrectedText {
  text: string;
  verified: VerifiedQuote[];
  /** Text that was presented as Quran but matches no verse. It stays in the text, without Quran marking. */
  unverified: string[];
}

interface MushafWord {
  surah: number;
  ayah: number;
  text: string;
  spellings: Set<string>;
}

const LETTER = /[\u0621-\u064A\u0671]/;
const NOT_LETTERS = /[^\u0621-\u063A\u0641-\u064A]/g;
/** What separates the pieces of one quote: omissions, verse ends, verse numbers. */
const SEPARATOR = /(\s*(?:\.{2,}|…|۝|\*|[([{]?[0-9٠-٩]+[)\]}]?)\s*)/;
const RECITATION_MARKS = /[\u06D6-\u06ED]/g;
const TAG = /<quran\b[^>]*>/g;

/** One spelling for the ways a word is commonly typed: إ أ آ as ا, ؤو as و, ئي as ي. */
function spelling(word: string): string {
  return word
    .normalize('NFC')
    .replace(/\u0627\u0653|[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/[\u0649\u06E7]/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/\u0621/g, '')
    .replace(NOT_LETTERS, '')
    .replace(/وو/g, 'و')
    .replace(/يي/g, 'ي');
}

/** Everyday spelling writes some of the Mushaf's small alefs as letters and omits others (السموات). */
function spellings(uthmani: string, simple?: string): Set<string> {
  let forms = [''];
  for (const part of uthmani.split('\u0670')) {
    const next = spelling(part);
    forms = forms[0] === '' && forms.length === 1 ? [next] : forms.flatMap((f) => [f + '\u0627' + next, f + next]);
  }
  if (simple) forms.push(spelling(simple));
  return new Set(forms);
}

/** Words to compare. يا and ها are one word with what follows, as in the Mushaf. */
function words(text: string): string[] {
  const out: string[] = [];
  let prefix = '';
  for (const raw of text.split(/\s+/)) {
    const word = spelling(raw.replace(/\u0670/g, '\u0627'));
    if (!word) continue;
    if (/^[وف]?يا$|^ها$/.test(word)) {
      prefix += word;
      continue;
    }
    out.push(prefix + word);
    prefix = '';
  }
  if (prefix) out.push(prefix);
  return out;
}

/** The same quote may carry small alefs (الرَّحْمَٰن): try them as letters, then without. */
function readings(text: string): string[][] {
  return [words(text), words(text.replace(/\u0670/g, ''))];
}

/**
 * Finds which verse a quote comes from by its words alone. A quote matches only if
 * all its words follow each other in the Mushaf, so a wrong word is never accepted,
 * and settled quotes come back in the Mushaf's own words.
 */
export class VerseFinder {
  private mushaf: MushafWord[] = [];
  private byWord = new Map<string, number[]>();

  constructor() {
    for (const verse of versesData as QuranVerse[]) {
      const uthmani = verse.text.split(/\s+/).filter((w) => LETTER.test(w));
      const simple = words(verse.textSimple);
      uthmani.forEach((text, i) => {
        const word = {
          surah: verse.surah,
          ayah: verse.ayah,
          text,
          spellings: spellings(text, simple.length === uthmani.length ? simple[i] : undefined),
        };
        for (const s of word.spellings) {
          const places = this.byWord.get(s);
          if (places) places.push(this.mushaf.length);
          else this.byWord.set(s, [this.mushaf.length]);
        }
        this.mushaf.push(word);
      });
    }
  }

  /** The quote in the Mushaf's words, or null if any of it is not in the Quran as quoted. */
  verifyQuote(quote: string, options: VerifyOptions = {}): VerifiedQuote | null {
    const matches: VerseMatch[] = [];
    let text = '';
    for (const [i, part] of quote.trim().split(SEPARATOR).entries()) {
      if (i % 2) {
        text += part;
      } else if (LETTER.test(part)) {
        const found = this.matchPiece(part, options);
        if (!found) return null;
        matches.push(...found);
        text += found.map((m) => m.text).join(' ۝ ');
      }
    }
    return matches.length ? { text: text.trim(), matches } : null;
  }

  /**
   * Checks everything a text presents as Quran: <quran> tags and ﴿﴾. What matches is replaced
   * by the Mushaf's words in ﴿﴾. What doesn't keeps its words and loses the marking.
   */
  correctText(input: string, options: Pick<VerifyOptions, 'surah'> = {}): CorrectedText {
    const verified: VerifiedQuote[] = [];
    const unverified: string[] = [];
    const quoted = /(?:﴿\s*)?<quran\b([^>]*)>([\s\S]*?)<\/quran>(?:\s*﴾)?|﴿([^﴿﴾]*)﴾/g;
    const text = input.replace(quoted, (_, attributes?: string, tagged?: string, bracketed?: string) => {
      const quote = (tagged ?? bracketed ?? '').replace(/[﴿﴾]/g, '').replace(TAG, '').trim();
      const reference = attributes?.match(/\d+:\d+(?:-\d+)?/)?.[0];
      const result = this.verifyQuote(quote, { ...options, reference });
      if (result) {
        verified.push(result);
        return `﴿${result.text}﴾`;
      }
      if (quote) unverified.push(quote);
      return quote.replace(RECITATION_MARKS, '');
    });
    return { text: text.replace(/<\/?quran\b[^>]*>/g, ''), verified, unverified };
  }

  private matchPiece(piece: string, options: VerifyOptions): VerseMatch[] | null {
    for (const quote of readings(piece)) {
      const whole = this.match(quote, options, piece);
      if (whole) return [whole];
      // The basmala is recited before a surah's first verse without being part of it.
      const [basmala, first] = [quote.slice(0, 4), quote.slice(4)];
      if (first.length && basmala.join(' ') === 'بسم الله الرحمن الرحيم') {
        const starts = this.places(first).filter((p) => this.mushaf[p].ayah === 1 && this.startsVerse(p));
        const opening = starts.length ? this.toMatch(starts, first.length, options, piece) : null;
        if (opening) return [this.match(basmala, { reference: '1:1' }, piece)!, opening];
      }
    }
    return null;
  }

  private match(quote: string[], options: VerifyOptions, piece: string): VerseMatch | null {
    const places = this.places(quote);
    if (places.length) return this.toMatch(places, quote.length, options, piece);
    const joined = this.placesAfterJoiner(quote);
    if (!joined.length) return null;
    const match = this.toMatch(joined, quote.length, options, piece);
    return match.settled ? { ...match, text: match.text.replace(/^[وف][\u064B-\u0652]*/, '') } : match;
  }

  private places(quote: string[]): number[] {
    if (!quote.length) return [];
    return (this.byWord.get(quote[0]) ?? []).filter((start) =>
      quote.every((word, i) => {
        const at = this.mushaf[start + i];
        return at?.surah === this.mushaf[start].surah && at.spellings.has(word);
      })
    );
  }

  /** Quotes often leave out the و or ف that joins a verse to what comes before it. */
  private placesAfterJoiner(quote: string[]): number[] {
    if (quote.length < 2) return [];
    return ['و', 'ف'].flatMap((joiner) =>
      this.places([joiner + quote[0], ...quote.slice(1)]).filter((p) => this.mushaf[p].text.startsWith(joiner))
    );
  }

  private startsVerse(place: number): boolean {
    return place === 0 || this.mushaf[place - 1].ayah !== this.mushaf[place].ayah;
  }

  private toMatch(
    places: number[],
    length: number,
    { reference, surah }: VerifyOptions,
    piece: string
  ): VerseMatch {
    const ref = (p: number) => {
      const { surah: s, ayah } = this.mushaf[p];
      const last = this.mushaf[p + length - 1].ayah;
      return `${s}:${ayah}${last === ayah ? '' : `-${last}`}`;
    };
    const text = (p: number) => {
      const run = this.mushaf.slice(p, p + length);
      return run.map((w, i) => (i && w.ayah !== run[i - 1].ayah ? '۝ ' : '') + w.text).join(' ');
    };
    const claimed = reference?.split('-')[0];
    const meant =
      places.find((p) => ref(p).split('-')[0] === claimed) ??
      places.find((p) => this.mushaf[p].surah === surah);
    const chosen = meant ?? places[0];
    const settled = meant !== undefined || new Set(places.map(text)).size === 1;
    return {
      reference: ref(chosen),
      references: [...new Set(places.map(ref))],
      settled,
      text: settled ? text(chosen) : piece.trim(),
    };
  }
}
