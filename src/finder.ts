import versesData from '../data/quran-verses.min.json';
import type { QuranVerse } from './types';

/** A run of consecutive Mushaf words that a quote matches word for word. */
export interface VerseMatch {
  /** The chosen place, e.g. "2:255" or "112:1-2" */
  reference: string;
  /** Every place these words occur. More than one means the words alone don't say which verse was meant. */
  references: string[];
  /**
   * False when the words occur in several places with different vowels, and neither the
   * quote's own vowels nor the options say which was meant.
   */
  settled: boolean;
  /** The Mushaf's own words (Uthmani script), or the quote's letters without vowels when it isn't settled. */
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

/** Words of the Mushaf that a piece of a quote could be. */
interface Place {
  start: number;
  length: number;
  /** The quote leaves out the و or ف that starts the first word. */
  joinerLeftOut?: boolean;
}

interface MushafWord {
  surah: number;
  ayah: number;
  text: string;
  spellings: Set<string>;
}

const LETTER = /[\u0621-\u063A\u0641-\u064A\u0671]/;
const NOT_LETTERS = /[^\u0621-\u063A\u0641-\u064A]/g;
/** Letters no Mushaf word is written with. A quote that has them is not a clean quote. */
const FOREIGN_LETTER = /(?![\u0621-\u064A\u0671\u06E5\u06E6])\p{L}/u;
const OMISSION = /\s*(?:\.{2,}|…)\s*/;
const JOINER = /^[وف][\u064B-\u0652]*/;
const BASMALA = 'بسم الله الرحمن الرحيم';
const RECITATION_MARKS = /[\u06D6-\u06ED]/g;
const TAG = /<\/?quran(?=[\s/>])[^<>]*>/gi;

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
    .replace(/(?<=.)وو/g, 'و')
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

const VOWEL = '[\u064B-\u0650]';
const FIRST_VOWEL = new RegExp(`^.\u0651?(${VOWEL})`);
const LAST_MARK = /[\u064B-\u0652]?\u0651?$/;

const letters = (word: string) => word.replace(/[^\u0621-\u063A\u0641-\u064A\u0671]/g, '');

/** The text without signs that only guide recitation, so that two places with the same words compare equal. */
function plainMarks(text: string): string {
  return text
    .replace(/[^\u0621-\u063A\u0641-\u0651\u0670\u0671 ]/g, '')
    .replace(/(^| )(.)\u0651/g, '$1$2')
    .replace(/ +/g, ' ');
}

/** Whether a word's vowels, as far as they are written, are those of a Mushaf word. */
function vowelsFit(written: string, mushaf: string): boolean {
  const marks = (word: string) => plainMarks(word).match(/[\u064B-\u0651]/g) ?? [];
  const [given, actual] = [marks(written), marks(mushaf)];
  const [first, actualFirst] = [written.match(FIRST_VOWEL)?.[1], plainMarks(mushaf).match(FIRST_VOWEL)?.[1]];
  if (first && actualFirst && first !== actualFirst) return false;
  const last = written.replace(/[^\u0621-\u0652]+$/, '').match(LAST_MARK)?.[0].replace('\u0651', '');
  const actualLast = plainMarks(mushaf).match(LAST_MARK)?.[0].replace('\u0651', '') ?? '';
  if (last && (last === '\u0652' ? '' : last) !== actualLast) return false;
  let at = 0;
  for (const mark of actual) if (mark === given[at]) at++;
  return at === given.length;
}

/**
 * Finds which verse a quote comes from by its words alone. A quote matches only if
 * all its words follow each other in the Mushaf, so a wrong word is never accepted,
 * and settled quotes come back in the Mushaf's own words.
 */
export class VerseFinder {
  private mushaf: MushafWord[] = [];
  private byWord = new Map<string, number[]>();
  private plain = new Set<string>();
  /** First three letters of words that start with their own و or ف: the Mushaf also has them after a prefix. */
  private rooted = new Set<string>();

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
        const inner = text.replace(/^(?:[وف]َ|[بل]ِ|ٱلْ)/, '');
        if (inner !== text && /^[وف]/.test(inner)) this.rooted.add(letters(inner).slice(0, 3));
        this.plain.add(plainMarks(text));
      });
    }
  }

  /** The quote in the Mushaf's words, or null if any of it is not in the Quran as quoted. */
  verifyQuote(quote: string, options: VerifyOptions = {}): VerifiedQuote | null {
    if (FOREIGN_LETTER.test(quote) || quote.includes('ءء')) return null;
    let pieces = quote.split(OMISSION).filter((piece) => LETTER.test(piece));
    if (!pieces.length) return null;
    const matches: VerseMatch[] = [];
    let candidates = pieces.map((piece) => this.findPiece(piece));

    // The basmala is recited before a surah's first verse without being part of it.
    if (!candidates[0].length) {
      const opening = this.afterBasmala(pieces[0]);
      if (!opening) return null;
      matches.push(this.toMatch(this.findPiece(BASMALA), { reference: '1:1' }, BASMALA).match);
      pieces = [opening.piece, ...pieces.slice(1)];
      candidates = [opening.places, ...candidates.slice(1)];
    }

    // Around an omission, the pieces must follow each other in one surah. One word proves nothing.
    if (pieces.length > 1) {
      if (candidates.some((places) => !places.length || places[0].length < 2)) return null;
      for (let i = pieces.length - 2; i >= 0; i--) {
        candidates[i] = candidates[i].filter((place) => candidates[i + 1].some((next) => this.follows(next, place)));
        if (!candidates[i].length) return null;
      }
    }

    const found: VerseMatch[] = [];
    let before: Place | undefined;
    pieces.forEach((piece, i) => {
      const places = candidates[i].filter((place) => !before || this.follows(place, before));
      const { place, match } = this.toMatch(places, options, piece);
      before = place;
      found.push(match);
    });
    const text = [...matches.map((m) => m.text), found.map((m) => m.text).join(' ... ')].join(' ۝ ');
    return { text, matches: [...matches, ...found] };
  }

  /**
   * Checks everything a text presents as Quran: <quran> tags and ﴿﴾. What matches is replaced
   * by the Mushaf's words in ﴿﴾. What doesn't keeps its words and loses the marking.
   */
  correctText(input: string, options: Pick<VerifyOptions, 'surah'> = {}): CorrectedText {
    const verified: VerifiedQuote[] = [];
    const unverified: string[] = [];
    const quoted = /(?:﴿\s*)?<quran(?=[\s>])([^<>]*)>((?:(?!<quran[\s>])[\s\S])*?)<\/quran\s*>(?:\s*﴾)?|﴿([^﴿﴾]*)﴾/gi;
    // Checked quotes are set aside, so that every bracket or tag left over can be removed.
    const checked: string[] = [];
    const rest = input.replace(/\uE000/g, '').replace(quoted, (_, attributes?: string, tagged?: string, bracketed?: string) => {
      const quote = (tagged ?? bracketed ?? '').replace(/[﴿﴾]/g, '').replace(TAG, '').trim();
      const reference = attributes?.match(/\d+:\d+(?:-\d+)?/)?.[0];
      const result = this.verifyQuote(quote, { ...options, reference });
      if (result) {
        verified.push(result);
        return `\uE000${checked.push(`﴿${result.text}﴾`) - 1}\uE000`;
      }
      if (quote) unverified.push(quote);
      return quote.replace(RECITATION_MARKS, '');
    });
    const text = rest.replace(TAG, '').replace(/[﴿﴾]/g, '').replace(/\uE000(\d+)\uE000/g, (_, i) => checked[+i]);
    return { text, verified, unverified };
  }

  private findPiece(piece: string): Place[] {
    for (const quote of readings(piece)) {
      const starts = this.places(quote);
      if (starts.length) return starts.map((start) => ({ start, length: quote.length }));
      const joined = this.placesAfterJoiner(quote);
      if (joined.length) return joined.map((start) => ({ start, length: quote.length, joinerLeftOut: true }));
    }
    return [];
  }

  private afterBasmala(piece: string): { piece: string; places: Place[] } | null {
    const written = piece.split(/\s+/).filter((w) => LETTER.test(w));
    if (written.length < 5 || !readings(written.slice(0, 4).join(' ')).some((r) => r.join(' ') === BASMALA)) return null;
    const rest = written.slice(4).join(' ');
    const places = this.findPiece(rest).filter(
      ({ start, joinerLeftOut }) =>
        !joinerLeftOut && this.mushaf[start].ayah === 1 && ![1, 9].includes(this.mushaf[start].surah) && this.startsVerse(start)
    );
    return places.length ? { piece: rest, places } : null;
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
      this.places([joiner + quote[0], ...quote.slice(1)]).filter(
        (p) => this.isJoiner(this.mushaf[p].text)
      )
    );
  }

  /** Whether the و or ف that starts a Mushaf word joins it to what comes before. In فضل and فريق it doesn't. */
  private isJoiner(word: string): boolean {
    const rest = word.replace(/^[وف]\u064E/, '');
    if (rest === word) return false;
    if (this.plain.has(plainMarks(rest))) return true;
    return (
      /^(?:ٱ|[\u0621-\u064A][\u064B-\u0650])/.test(rest) &&
      letters(rest).length > 2 &&
      !this.rooted.has(letters(word).slice(0, 3))
    );
  }

  private follows(next: Place, place: Place): boolean {
    return (
      next.start >= place.start + place.length && this.mushaf[next.start].surah === this.mushaf[place.start].surah
    );
  }

  private startsVerse(place: number): boolean {
    return place === 0 || this.mushaf[place - 1].ayah !== this.mushaf[place].ayah;
  }

  private text({ start, length, joinerLeftOut }: Place): string {
    const run = this.mushaf.slice(start, start + length);
    const text = run.map((w, i) => (i && w.ayah !== run[i - 1].ayah ? '۝ ' : '') + w.text).join(' ');
    return joinerLeftOut ? text.replace(JOINER, '') : text;
  }

  private toMatch(
    places: Place[],
    { reference, surah }: VerifyOptions,
    piece: string
  ): { place: Place; match: VerseMatch } {
    const ref = ({ start, length }: Place) => {
      const { surah: s, ayah } = this.mushaf[start];
      const last = this.mushaf[start + length - 1].ayah;
      return `${s}:${ayah}${last === ayah ? '' : `-${last}`}`;
    };
    const written = piece.normalize('NFC').split(/\s+/).filter((w) => LETTER.test(w));
    const asWords = (place: Place) => this.text(place).normalize('NFC').split(/ (?:۝ )?/);
    const sameMarks = (text: string[]) => plainMarks(text.join(' '));
    const claimed = reference?.split('-')[0];
    let meant = places;
    for (const test of [
      (p: Place) => asWords(p).join(' ') === written.join(' '),
      (p: Place) => {
        const words = asWords(p);
        return words.length !== written.length || words.every((word, i) => vowelsFit(written[i], word));
      },
      (p: Place) => sameMarks(asWords(p)) === sameMarks(written),
      (p: Place) => this.mushaf[p.start].surah === surah,
      (p: Place) => ref(p).split('-')[0] === claimed,
    ]) {
      const some = meant.filter(test);
      if (some.length) meant = some;
    }
    const settled = new Set(meant.map((p) => sameMarks(asWords(p)))).size === 1;
    const match = {
      reference: ref(meant[0]),
      references: [...new Set(places.map(ref))],
      settled,
      text: settled
        ? this.text(meant[0])
        : written.map((w) => w.replace(/[^\u0621-\u063A\u0641-\u064A\u0670\u0671]/g, '')).join(' '),
    };
    return { place: meant[0], match };
  }
}
