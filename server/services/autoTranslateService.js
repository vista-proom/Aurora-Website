/**
 * AURORA GROUP — AUTOMATIC TRANSLATION PLUGIN (Server Engine)
 * Automatically translates dynamic content (Projects, Deliverables, Industries,
 * Services, Legal Copy, and CMS text) between English and Arabic so staff never
 * have to enter content twice. Includes an in-memory cache for zero-lag repeats.
 */

const translationCache = new Map();
const MAX_CACHE_ENTRIES = 2500;

// Marketing & Production Glossary (avoids literal translations like "Home" -> "بيت")
const AGENCY_GLOSSARY_AR = {
  'perfumes': 'عطور ومستحضرات فاخرة',
  'fitness': 'لياقة بدنية ورياضة',
  'medical': 'عيادات ورعاية طبية',
  'personal brands': 'علامات تجارية شخصية',
  'corporate': 'شركات ومؤسسات كبرى',
  'workspace': 'مساحات عمل',
  'home': 'الرئيسية',
  'video': 'إنتاج فيديو',
  'corporate & industrial video production': 'إنتاج الفيديو المؤسسي والصناعي',
  'cinematic commercials': 'إعلانات سينمائية',
  'graphic designs': 'تصاميم جرافيك',
  'advertised campaigns': 'حملات إعلانية ممولة',
  'cinema 4k commercial': 'إعلان سينمائي 4K',
  'color grading': 'تلوين سينمائي DaVinci',
  'meta ads scaling': 'إعلانات ميتا ونمو مبيعات',
  'packaging design stills': 'تصوير عبوات وهوية',
  'brand identity guide': 'دليل الهوية البصرية',
  'doctor interview reels': 'سلسلة مقابلات الأطباء',
  'social strategy': 'استراتيجية سوشيال ميديا',
  'landing page': 'صفحة هبوط مخصصة',
  'reel campaign': 'حملة ريلز',
  'lead generation funnel': 'قمع جذب العملاء المحتملين',
  'social ads': 'إعلانات السوشيال ميديا',
  'photography': 'التصوير الفوتوغرافي'
};

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

function setCached(key, val) {
  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest !== undefined) translationCache.delete(oldest);
  }
  translationCache.set(key, val);
}

/**
 * Checks whether text is already predominantly in the target language.
 */
export function isAlreadyInLanguage(text, targetLang) {
  const s = String(text || '').trim();
  if (!s) return true;
  const arMatches = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const enMatches = (s.match(/[A-Za-z]/g) || []).length;
  if (targetLang === 'ar') {
    return arMatches > 0 && arMatches >= enMatches * 0.6;
  }
  if (targetLang === 'en') {
    return enMatches > 0 && arMatches === 0;
  }
  return false;
}

/**
 * Normalizes bullet-style leading dots (e.g. ". Produced ... . Captured ...")
 * so multi-point project fields translate cleanly without stray periods in RTL.
 */
function normalizeInputText(raw) {
  return String(raw || '')
    .replace(/^\s*\.\s+/g, '• ')
    .replace(/\.\s+\.\s+/g, '. • ')
    .trim();
}

/**
 * Translates a single string to targetLang ('ar' or 'en').
 */
export async function translateText(text, targetLang = 'ar', sourceLang = 'auto') {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (raw.length > 5000) return raw;

  // Skip pure numbers, emails, URLs, or strings with no letters in either script
  if (!ARABIC_CHAR_RE.test(raw) && !LATIN_CHAR_RE.test(raw)) return raw;
  if (/^(https?:\/\/|mailto:|tel:|www\.)\S+$/i.test(raw)) return raw;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) return raw;

  if (isAlreadyInLanguage(raw, targetLang)) {
    return raw;
  }

  if (targetLang === 'ar') {
    const glossaryHit = AGENCY_GLOSSARY_AR[raw.toLowerCase().trim()];
    if (glossaryHit) return glossaryHit;
  }

  const normalized = normalizeInputText(raw);
  const cacheKey = `${sourceLang}:${targetLang}:${normalized}`;
  if (translationCache.has(cacheKey)) {
    return translationCache.get(cacheKey);
  }

  const sl = sourceLang === 'auto' ? (targetLang === 'ar' ? 'en' : 'ar') : sourceLang;
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(normalized)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AuroraAutoTranslate/1.0)' }
      });
      if (!resp.ok) {
        if (attempt === 0) await new Promise(r => setTimeout(r, 300));
        continue;
      }
      const data = await resp.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = data[0]
          .map(seg => (Array.isArray(seg) ? seg[0] : ''))
          .join('')
          .trim();
        if (translated && translated !== normalized) {
          setCached(cacheKey, translated);
          return translated;
        }
      }
    } catch (err) {
      if (attempt === 0) await new Promise(r => setTimeout(r, 300));
      else console.warn('[AutoTranslate Warning]:', err.message);
    }
  }

  return raw;
}

/**
 * Translates an array of strings with deduplication and bounded concurrency.
 * Returns an object mapping each original input string -> translated string.
 */
export async function translateBatch(texts = [], targetLang = 'ar', sourceLang = 'auto') {
  const unique = [...new Set(
    (Array.isArray(texts) ? texts : [])
      .map(t => String(t || '').trim())
      .filter(Boolean)
      .slice(0, 80)
  )];

  const result = {};
  const concurrency = 6;
  for (let i = 0; i < unique.length; i += concurrency) {
    const chunk = unique.slice(i, i + concurrency);
    const settled = await Promise.all(
      chunk.map(async (item) => [item, await translateText(item, targetLang, sourceLang)])
    );
    for (const [orig, trans] of settled) {
      result[orig] = trans;
    }
  }
  return result;
}

/**
 * Automatically populates missing Arabic or English fields on a project payload
 * (on creation or update) so staff only need to type in one language.
 */
export async function autoTranslateProject(projectData = {}, previousProject = null) {
  const p = { ...projectData };
  const prev = previousProject || {};

  const bilingualPairs = [
    ['titleEn', 'titleAr'],
    ['summaryEn', 'summaryAr'],
    ['challengeEn', 'challengeAr'],
    ['solutionEn', 'solutionAr'],
    ['resultEn', 'resultAr']
  ];

  await Promise.all(bilingualPairs.map(async ([enKey, arKey]) => {
    const enVal = String(p[enKey] ?? prev[enKey] ?? '').trim();
    let arVal = String(p[arKey] ?? '').trim();
    const prevEn = String(prev[enKey] || '').trim();
    const prevAr = String(prev[arKey] || '').trim();

    // If English changed during an edit and user didn't supply a new Arabic override, re-translate
    const enChangedWithoutNewAr = Boolean(prevEn && enVal && enVal !== prevEn && (!p[arKey] || p[arKey] === prevAr));

    if (enVal && (!arVal || !isAlreadyInLanguage(arVal, 'ar') || enChangedWithoutNewAr) && (!prevAr || !isAlreadyInLanguage(prevAr, 'ar') || enChangedWithoutNewAr)) {
      const candidate = await translateText(enVal, 'ar', 'en');
      if (isAlreadyInLanguage(candidate, 'ar')) {
        p[arKey] = candidate;
      }
    } else if (!arVal && prevAr && isAlreadyInLanguage(prevAr, 'ar')) {
      p[arKey] = prevAr;
    }

    // Conversely, if staff entered Arabic only into an *En field or *Ar field without English
    const finalAr = String(p[arKey] || '').trim();
    if (!enVal && finalAr) {
      p[enKey] = await translateText(finalAr, 'en', 'ar');
    } else if (enVal && isAlreadyInLanguage(enVal, 'ar') && !finalAr) {
      // Staff typed Arabic directly into the primary field! Keep Arabic in *Ar and auto-generate English in *En!
      p[arKey] = enVal;
      p[enKey] = await translateText(enVal, 'en', 'ar');
    }
  }));

  // Auto-translate deliverables list -> deliverablesAr
  const deliverables = Array.isArray(p.deliverables)
    ? p.deliverables
    : (Array.isArray(prev.deliverables) ? prev.deliverables : []);
  if (deliverables.length) {
    const map = await translateBatch(deliverables, 'ar', 'auto');
    p.deliverablesAr = deliverables.map(d => map[String(d || '').trim()] || d);
  }

  // Auto-translate custom industryCategory -> industryCategoryAr
  const industry = String(p.industryCategory ?? prev.industryCategory ?? '').trim();
  if (industry) {
    p.industryCategoryAr = await translateText(industry, 'ar', 'auto');
  }

  return p;
}

/**
 * Automatically populates missing Arabic or English fields on a service payload.
 */
export async function autoTranslateServicePayload(serviceData = {}, prevService = null) {
  const s = { ...serviceData };
  const prev = prevService || {};

  const pairs = [
    ['nameEn', 'nameAr'],
    ['descEn', 'descAr']
  ];
  await Promise.all(pairs.map(async ([enKey, arKey]) => {
    const enVal = String(s[enKey] ?? prev[enKey] ?? '').trim();
    const arVal = String(s[arKey] ?? '').trim();
    const prevEn = String(prev[enKey] || '').trim();
    const prevAr = String(prev[arKey] || '').trim();
    const enChangedWithoutNewAr = Boolean(prevEn && enVal && enVal !== prevEn && (!s[arKey] || s[arKey] === prevAr));

    if (enVal && (!arVal || enChangedWithoutNewAr) && (!prevAr || enChangedWithoutNewAr)) {
      s[arKey] = await translateText(enVal, 'ar', 'en');
    } else if (!arVal && prevAr) {
      s[arKey] = prevAr;
    } else if (!enVal && arVal) {
      s[enKey] = await translateText(arVal, 'en', 'ar');
    }
  }));

  if (Array.isArray(s.items) && s.items.length) {
    s.items = await Promise.all(s.items.map(async (item) => {
      if (!item || typeof item !== 'object') return item;
      const en = String(item.en || '').trim();
      const ar = String(item.ar || '').trim();
      if (en && !ar) return { ...item, ar: await translateText(en, 'ar', 'en') };
      if (ar && !en) return { ...item, en: await translateText(ar, 'en', 'ar') };
      return item;
    }));
  }

  return s;
}

