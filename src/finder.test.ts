import { describe, expect, it } from 'vitest';
import { QuranValidator, VerseFinder } from './index';

const finder = new VerseFinder();
const verse = (s: number, a: number) => new QuranValidator().getVerse(s, a)!.text;

describe('VerseFinder.verifyQuote', () => {
  it('recognises part of a verse in everyday spelling and returns the Mushaf words', () => {
    const r = finder.verifyQuote('ويقيمون الصلاة')!;
    expect(verse(2, 3)).toContain(r.text);
    expect(r.matches[0].references).toContain('2:3');
  });

  it('recognises every verse in its own Mushaf spelling, unchanged', () => {
    const quran = new QuranValidator();
    for (const v of quran.getAllSurahs().flatMap((s) => quran.getSurahVerses(s.number))) {
      const r = finder.verifyQuote(v.text, { reference: `${v.surah}:${v.ayah}` });
      expect(r?.matches[0].reference, `${v.surah}:${v.ayah}`).toBe(`${v.surah}:${v.ayah}`);
    }
  });

  it('accepts other common spellings', () => {
    for (const text of ['ما كانوا به يستهزؤون', 'وَلَقَدِ اسْتُهْزِىءَ بِرُسُلٍ', 'إنك رؤوف رحيم', 'وورث سليمان داوود']) {
      expect(finder.verifyQuote(text), text).not.toBeNull();
    }
  });

  it('is not thrown off by pause marks or a separate يا', () => {
    expect(finder.verifyQuote('ذلك الكتاب لا ريب فيه')!.matches[0].references).toEqual(['2:2']);
    expect(finder.verifyQuote('يا أيها الناس اعبدوا ربكم')!.matches[0].references).toEqual(['2:21']);
    expect(finder.verifyQuote('خلق السموات والأرض')).not.toBeNull();
  });

  it('never swaps in a different verse because the reference is wrong', () => {
    const r = finder.verifyQuote('إنا أعطيناك الكوثر', { reference: '112:1' })!;
    expect(r.text).toBe(verse(108, 1));
    expect(r.matches[0].references).toEqual(['108:1']);
  });

  it('rejects misquotes, fabrications and hadith', () => {
    for (const text of [
      'الذين يوقنون أنهم ملاقو ربهم',
      'قل رب إني ليس لي رب إلا هو',
      'كلكم راع وكلكم مسؤول عن رعيته',
      'كذلك يريهم الله لهم حسرات عليهم',
      'فليقتحم العقبة',
      'الله لا إله إلا هو الحي العظيم',
    ]) {
      expect(finder.verifyQuote(text), text).toBeNull();
      expect(finder.verifyQuote(text, { reference: '2:255' }), text).toBeNull();
    }
  });

  it('tells apart words that differ only by a hamza or alef', () => {
    expect(finder.verifyQuote('ونجينا الذين آمنوا وكانوا يتقون')!.matches[0].references).toEqual(['41:18']);
    expect(finder.verifyQuote('وأنجينا الذين آمنوا وكانوا يتقون')!.matches[0].references).toEqual(['27:53']);
    expect(finder.verifyQuote('قل ربك للملائكة')).toBeNull();
  });

  it('lists every place a repeated verse occurs, and uses the reference or surah to choose', () => {
    const text = 'فبأي آلاء ربكما تكذبان';
    expect(finder.verifyQuote(text)!.matches[0].references).toHaveLength(31);
    expect(finder.verifyQuote(text, { reference: '55:77' })!.matches[0].reference).toBe('55:77');
    expect(finder.verifyQuote('الم', { surah: 29 })!.matches[0].reference).toBe('29:1');
  });

  it('accepts a quote that leaves out the joining و or ف, without adding it', () => {
    const r = finder.verifyQuote('إياك نستعين')!;
    expect(r.matches[0].references).toEqual(['1:5']);
    expect(verse(1, 5)).toContain(r.text);
    expect(r.text.normalize('NFC')).toMatch(/^إ/);
    expect(finder.verifyQuote('إن هذه أمتكم أمة واحدة وأنا ربكم فاتقون')!.matches[0].references).toEqual(['23:52']);
    expect(finder.verifyQuote('وإن هذه أمتكم أمة واحدة وأنا ربكم فاعبدون')).toBeNull();
  });

  it('does not guess the vowels of a phrase that occurs with different ones', () => {
    const r = finder.verifyQuote('الله')!;
    expect(r.matches[0].settled).toBe(false);
    expect(r.text).toBe('الله');
    expect(finder.verifyQuote('الله', { reference: '2:255' })!.text).toBe(verse(2, 255).split(' ')[0]);
  });

  it('follows a quote across verses and keeps the verse separator', () => {
    const r = finder.verifyQuote('قل هو الله أحد الله الصمد')!;
    expect(r.matches[0].reference).toBe('112:1-2');
    expect(r.text).toBe(`${verse(112, 1)} ۝ ${verse(112, 2)}`);
  });

  it('checks each piece of a quote with omissions, and fails if one piece fails', () => {
    const r = finder.verifyQuote('الله لا إله إلا هو الحي القيوم ... وسع كرسيه السماوات والأرض')!;
    expect(r.matches.map((m) => m.reference)).toEqual(['2:255', '2:255']);
    expect(r.text).toContain(' ... ');
    expect(finder.verifyQuote('الله لا إله إلا هو الحي القيوم ... وهذا كلام آخر')).toBeNull();
  });

  it('accepts the basmala recited before the first verse of a surah', () => {
    const r = finder.verifyQuote('بسم الله الرحمن الرحيم قل هو الله أحد')!;
    expect(r.matches.map((m) => m.reference)).toEqual(['1:1', '112:1']);
    expect(finder.verifyQuote('بسم الله الرحمن الرحيم الله الصمد')).toBeNull();
  });

  it('uses the vowels of the quote to settle which place was meant', () => {
    expect(verse(2, 282)).toContain(finder.verifyQuote('اللَّهَ', { reference: '2:282' })!.text);
    expect(finder.verifyQuote('اللَّهَ', { reference: '2:282' })!.matches[0].settled).toBe(true);
    expect(finder.verifyQuote('مُنْ')!.text).toBe('من');
    expect(finder.verifyQuote('خَلْقَ')!.text).toBe('خَلْقَ');
    expect(finder.verifyQuote('خَلَقَ')!.text).toBe('خَلَقَ');
  });

  it('settles places that differ only in recitation signs', () => {
    expect(finder.verifyQuote('يا أيها الذين آمنوا')!.matches[0].settled).toBe(true);
  });

  it('resolves the pieces around an omission in order', () => {
    const far = finder.verifyQuote('الم ذلك ... بِمَا أَنْزَلَ')!; // not أُنزِلَ in 2:4
    expect(far.matches.map((m) => m.reference)).toEqual(['2:1-2', '2:90']);
    const next = finder.verifyQuote('فاتقوا الله وأطيعون ... وما أسألكم عليه من أجر', { reference: '26:126' })!;
    expect(next.matches.map((m) => m.reference)).toEqual(['26:126', '26:127']);
  });

  it('rejects links, translations, loose words around omissions, and cut words', () => {
    for (const text of [
      'الله (hello)',
      '[الله](https://example.com)',
      'إن * الله * يحب * الكافرين',
      'إن الله ... يحب ... الكافرين',
      'الله الصمد ... قل هو الله أحد',
      'ضل الله',
      'دية طعام',
      'اتوا بسورة',
      'سع كرسيه',
      'ضلنا بعضهم',
      'عد الله',
      'الله ءءء',
      'بسم الله الرحمن الرحيم بسم الله الرحمن الرحيم',
      'بسم الله الرحمن الرحيم براءة من الله',
    ]) {
      expect(finder.verifyQuote(text), text).toBeNull();
    }
  });

  it('returns null for empty and non-Arabic text', () => {
    expect(finder.verifyQuote('')).toBeNull();
    expect(finder.verifyQuote('hello')).toBeNull();
  });
});

describe('VerseFinder.correctText', () => {
  it('replaces verified quotes with the Mushaf text and unmarks the rest', () => {
    const r = finder.correctText(
      'قال: <quran ref="112:1">إنا أعطيناك الكوثر</quran> ثم ﴿كُلُّكُمْ رَاعٍۚ﴾ وقال ﴿ويقيمون الصلاة﴾.'
    );
    expect(r.text).toBe(`قال: ﴿${verse(108, 1)}﴾ ثم كُلُّكُمْ رَاعٍ وقال ﴿${finder.verifyQuote('ويقيمون الصلاة')!.text}﴾.`);
    expect(r.unverified).toEqual(['كُلُّكُمْ رَاعٍۚ']);
    expect(r.verified).toHaveLength(2);
  });

  it('handles brackets around and inside a tag, leaves other text alone, and is stable', () => {
    const once = finder.correctText('أ ﴿<quran ref="108:1">إنا أعطيناك الكوثر</quran>﴾ و <quran ref="108:1">﴿إنا أعطيناك الكوثر﴾</quran> ب').text;
    expect(once).toBe(`أ ﴿${verse(108, 1)}﴾ و ﴿${verse(108, 1)}﴾ ب`);
    expect(finder.correctText(once).text).toBe(once);
  });

  it('keeps the paragraphs around a tag', () => {
    const r = finder.correctText('أول\n\n<quran ref="108:1">إنا أعطيناك الكوثر</quran>\n\nثان');
    expect(r.text).toBe(`أول\n\n﴿${verse(108, 1)}﴾\n\nثان`);
  });

  it('never leaves unchecked text in ﴿﴾', () => {
    const kawthar = `﴿${verse(108, 1)}﴾`;
    for (const [input, expected] of [
      ['﴿﴿كلكم راع وكلكم مسؤول عن رعيته﴾﴾', 'كلكم راع وكلكم مسؤول عن رعيته'],
      ['﴿قال ﴿إنا أعطيناك الكوثر﴾ هنا﴾', `قال ${kawthar} هنا`],
      ['﴿كلام\n\n﴿إنا أعطيناك الكوثر﴾', `كلام\n\n${kawthar}`],
      ['<QURAN>**إنا أعطيناك الكوثر** (999)</QURAN>', kawthar],
      ['<quran ref="1:1">بلا إغلاق <quran ref="108:1">إنا أعطيناك الكوثر</quran>', `بلا إغلاق ${kawthar}`],
      ['<quran-verse>نص</quran-verse>', '<quran-verse>نص</quran-verse>'],
    ]) {
      expect(finder.correctText(input).text).toBe(expected);
    }
  });

  it('never leaves a stray tag', () => {
    expect(finder.correctText('<quran ref="x">كلامنا هنا</quran> <quran ref="1:1">بلا إغلاق').text).toBe('كلامنا هنا بلا إغلاق');
  });
});
