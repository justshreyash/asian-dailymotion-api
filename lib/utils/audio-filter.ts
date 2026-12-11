/**
 * Audio language filter — checks if a title meets the Asian (Korean / Chinese) + (Hindi or English) criteria.
 */

export function meetsAudioCriteria(audioLangs: string[]): boolean {
  const langs = audioLangs.map(l => l.toLowerCase());

  const hasAsianOriginal = langs.some(l =>
    l.includes('korean') ||
    l.includes('chinese') ||
    l.includes('mandarin') ||
    l.includes('cantonese') ||
    l.includes('original') ||
    l.includes('multi')
  );
  const hasHindi = langs.some(l => l.includes('hindi'));
  const hasEnglish = langs.some(l => l.includes('english') || l.includes('eng'));

  // Asian/Original audio must be present, plus at least one of Hindi or English
  return hasAsianOriginal && (hasHindi || hasEnglish);
}

/**
 * Quick check if "multi" likely means Korean/Chinese + dubbed.
 * "Multi" on 4KHDHub Asian content typically means Korean/Chinese + Hindi + English.
 */
export function isMultiAudioKorean(audioLangs: string[], kind: 'series' | 'movie', slug: string): boolean {
  const langs = audioLangs.map(l => l.toLowerCase());
  const hasMulti = langs.includes('multi');
  const isAsianCategory =
    slug.includes('korean') ||
    slug.includes('chinese') ||
    slug.includes('-series-') ||
    slug.includes('-drama-');

  if (hasMulti && isAsianCategory) return true;

  return meetsAudioCriteria(audioLangs);
}
