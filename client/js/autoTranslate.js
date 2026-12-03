/**
 * AURORA GROUP — CLIENT AUTO-TRANSLATION PLUGIN
 * Automatically translates dynamic content (Projects, Case Studies, Deliverables,
 * Industries, Services) and Legal screens (Privacy Policy & Terms & Conditions)
 * when Arabic ('ar') is active, while preserving HTML tags, links, emails, and
 * restoring original English copy cleanly when switching back to 'en'.
 */

import * as api from './api.js';

const STORAGE_KEY_AR = 'aurora_autotranslate_v1_ar';
const ARABIC_RE = /[\u0600-\u06FF]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;

// Pre-seeded translations for zero-flicker legal pages & common dynamic tags,
// while any new/modified text is translated dynamically via /api/translate.
const SEED_AR = {
  // Privacy Policy (#screen-privacy)
  'Legal & Compliance': 'الشؤون القانونية والامتثال',
  'Last updated: November 2026 · Conforming to Egyptian Data Protection Law & International Standards': 'آخر تحديث: نوفمبر 2026 · وفقاً لقانون حماية البيانات الشخصية المصري والمعايير الدولية',
  '1. Information We Collect': '1. المعلومات التي نجمعها',
  'Aurora Group collects information that you provide voluntarily when submitting a contact inquiry or discovery brief, including your name, brand name, business email, phone number, and project requirements. We also collect minimal technical logs (IP address and browser user-agent) strictly to prevent spam and monitor service availability.': 'تجمع مجموعة أورورا المعلومات التي تقدمها طوعاً عند إرسال طلب تواصل أو نموذج تعريف المشروع، بما في ذلك اسمك، واسم العلامة التجارية، والبريد الإلكتروني للعمل، ورقم الهاتف، ومتطلبات المشروع. كما نجمع الحد الأدنى من السجلات التقنية (عنوان البروتوكول ومعلومات المتصفح) حصرياً لمنع الرسائل المزعجة ومراقبة استقرار الخدمة.',
  '2. How We Use Your Information': '2. كيف نستخدم معلوماتك',
  'Your information is exclusively used to evaluate project feasibility, prepare commercial proposals, schedule strategic meetings, and communicate directly regarding your media and marketing campaigns. We never sell, rent, or trade client personal information.': 'تُستخدم معلوماتك حصرياً لتقييم جدوى المشروع، وإعداد العروض التجارية، وجدولة الاجتماعات الاستراتيجية، والتواصل المباشر بشأن حملاتك الإعلامية والتسويقية. نحن لا نبيع أو نؤجر أو نتاجر أبداً بالبيانات الشخصية لعملائنا.',
  '3. Cookie & Session Management': '3. ملفات تعريف الارتباط وإدارة الجلسات',
  'We use secure': 'نستخدم ملفات تعريف ارتباط جلسات آمنة من نوع',
  'session cookies to authenticate staff users securely without exposing sensitive tokens to client-side scripts. Public visitors can control performance analytics via our Cookie Preferences banner.': 'لمصادقة حسابات فريق العمل بأمان دون تعريض الرموز الحساسة للبرمجيات النصية في المتصفح. ويمكن لزوار الموقع التحكم في تحليلات الأداء عبر شريط تفضيلات ملفات تعريف الارتباط.',
  '4. Data Security & Retention': '4. أمن البيانات والاحتفاظ بها',
  'All data transmitted to our platform is encrypted in transit using industry-standard TLS/HTTPS protocols. We employ strict server-side access controls (RBAC) and row-level authorization to protect client data.': 'جميع البيانات المرسلة إلى منصتنا مشفرة أثناء النقل باستخدام بروتوكولات التشفير القياسية TLS/HTTPS. كما نطبق ضوابط وصول صارمة على مستوى الخادم وصلاحيات دقيقة لحماية بيانات العملاء.',
  '5. Your Rights & Inquiries': '5. حقوقك واستفساراتك',
  'You have the right to request access, correction, or permanent deletion of your inquiry details. Please contact our Data Officer directly at': 'يحق لك طلب الاطلاع على بيانات استفسارك أو تصحيحها أو حذفها نهائياً. يُرجى التواصل مباشرةً مع مسؤول حماية البيانات عبر البريد الإلكتروني',
  '← Back to Home': '→ العودة إلى الرئيسية',

  // Terms & Conditions (#screen-terms) — preserves "Aurora" in clause 1
  'Legal Agreement': 'اتفاقية قانونية',
  'Last updated: November 2026': 'آخر تحديث: نوفمبر 2026',
  '1. Agreement to Terms': '1. الموافقة على الشروط',
  'By accessing or using the Aurora platform, you agree to comply with and be bound by these Terms and Conditions and our Privacy Policy.': 'بدخولك إلى منصة Aurora أو استخدامها، فإنك توافق على الالتزام بهذه الشروط والأحكام وبسياسة الخصوصية الخاصة بنا.',
  '2. Intellectual Property Rights': '2. حقوق الملكية الفكرية',
  'All materials on this website, including cinematic showreels, commercial footage, photographs, branding marks, design systems, and code, are the proprietary intellectual property of Aurora Group or its clients. Unauthorized reproduction, distribution, or scraping is strictly prohibited.': 'جميع المواد المعروضة على هذا الموقع، بما في ذلك العروض السينمائية، واللقطات الإعلانية، والصور الفوتوغرافية، والعلامات التجارية، وأنظمة التصميم، والشيفرات البرمجية، هي ملكية فكرية خالصة لمجموعة أورورا أو لعملائها. ويُحظر تماماً نسخها أو توزيعها أو استخراجها دون تصريح مسبق.',
  '3. Service Engagements & Deliverables': '3. التعاقدات الخدمية والمخرجات',
  'Inquiries and brief submissions via this platform represent initial discovery requests and do not constitute a binding service contract until a formal Service Level Agreement (SLA) is signed by authorized representatives of both parties.': 'تُعد طلبات التواصل ونماذج تعريف المشاريع المقدمة عبر هذه المنصة طلبات استكشافية أولية، ولا تُشكّل عقد خدمة ملزماً إلا بعد توقيع اتفاقية مستوى خدمة رسمية (SLA) من قِبل الممثلين المفوضين لكلا الطرفين.',
  '4. Platform Security & Acceptable Use': '4. أمن المنصة والاستخدام المقبول',
  'Users agree not to probe, scan, or test the vulnerability of the system, inject malicious scripts, attempt unauthorized administrative access, or bypass rate-limiting controls.': 'يلتزم المستخدمون بعدم فحص النظام أو اختبار ثغراته، أو حقن برمجيات خبيثة، أو محاولة الوصول الإداري غير المصرح به، أو التحايل على ضوابط تحديد معدل الطلبات.',
  '5. Governing Law & Jurisdiction': '5. القانون الواجب التطبيق والاختصاص القضائي',
  'These Terms shall be governed by and construed in accordance with the laws of the Arab Republic of Egypt. Any disputes arising hereunder shall be subject to the exclusive jurisdiction of the competent courts in Egypt.': 'تخضع هذه الشروط وتُفسَّر وفقاً لقوانين جمهورية مصر العربية، وتختص المحاكم المصرية المختصة حصرياً بالنظر في أي نزاعات تنشأ عنها.',

  // Common dynamic deliverables & industries
  'Workspace': 'مساحات عمل',
  'Corporate & Industrial Video Production': 'إنتاج الفيديو المؤسسي والصناعي',
  'Video': 'إنتاج فيديو',
  'Home': 'الرئيسية',
  'Cinematic commercials': 'إعلانات سينمائية',
  'Graphic Designs': 'تصاميم جرافيك',
  'Advertised campaigns': 'حملات إعلانية ممولة',
  'Reel Campaign': 'حملة ريلز',
  'Lead Generation Funnel': 'قمع جذب العملاء المحتملين',
  'Social Ads': 'إعلانات السوشيال ميديا',
  'Photography': 'التصوير الفوتوغرافي'
};

const memCacheAr = new Map(Object.entries(SEED_AR));
const originalNodeState = new WeakMap();
let hydratedStorage = false;

function ensureStorageHydrated() {
  if (hydratedStorage) return;
  hydratedStorage = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AR);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (k && v) memCacheAr.set(k, v);
        }
      }
    }
  } catch {}
}

function persistStorage() {
  try {
    const obj = {};
    for (const [k, v] of memCacheAr.entries()) {
      if (!(k in SEED_AR)) obj[k] = v;
    }
    localStorage.setItem(STORAGE_KEY_AR, JSON.stringify(obj));
  } catch {}
}

function normalizeKey(str) {
  return String(str || '').replace(/\s+/g, ' ').trim();
}

export function getCachedAr(text) {
  ensureStorageHydrated();
  const key = normalizeKey(text);
  if (!key) return text;
  return memCacheAr.get(key) || null;
}

function isTranslatableEnglish(str) {
  const key = normalizeKey(str);
  if (!key || key.length < 2) return false;
  if (/^(https?:\/\/|mailto:|tel:|www\.)\S+$/i.test(key)) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) return false;
  if (/^[0-9+\-().,/\s:%]+$/.test(key)) return false;
  if (!LATIN_WORD_RE.test(key)) return false;
  const arCount = (key.match(/[\u0600-\u06FF]/g) || []).length;
  const enCount = (key.match(/[A-Za-z]/g) || []).length;
  return enCount > arCount;
}

async function fetchMissingTranslationsAr(texts = []) {
  ensureStorageHydrated();
  const missing = [...new Set(
    texts.map(normalizeKey).filter(k => k && !memCacheAr.has(k) && isTranslatableEnglish(k))
  )];
  if (!missing.length) return;

  try {
    const res = await api.translateBatch(missing, 'ar', 'en');
    if (res && res.success && res.translations) {
      let added = false;
      for (const orig of missing) {
        const translated = res.translations[orig];
        if (translated && translated !== orig) {
          memCacheAr.set(orig, translated);
          added = true;
        }
      }
      if (added) persistStorage();
    }
  } catch (err) {
    console.warn('[AutoTranslate Client Warning]:', err.message);
  }
}

function shouldSkipElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'TEXTAREA' || tag === 'INPUT') {
    return true;
  }
  if (el.id === 'screen-admin' || el.id === 'editProjectModal' || el.id === 'addWorkModal') {
    return true;
  }
  if (el.hasAttribute('data-no-translate') || el.hasAttribute('data-i18n')) {
    return true;
  }
  return false;
}

function collectTextNodes(rootEl) {
  const nodes = [];
  if (!rootEl) return nodes;

  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 1) {
      if (shouldSkipElement(node)) return;
      for (let child = node.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    } else if (node.nodeType === 3) {
      const val = node.nodeValue || '';
      if (val.trim().length > 0) {
        nodes.push(node);
      }
    }
  };

  walk(rootEl);
  return nodes;
}

/**
 * Translates all eligible English text nodes within rootEl when lang === 'ar',
 * and restores exact original English text nodes when lang === 'en'.
 */
export async function autoTranslateElement(rootEl, getLangFn) {
  if (!rootEl) return;
  if (rootEl.closest && rootEl.closest('#screen-admin, [data-no-translate], #editProjectModal, #addWorkModal')) return;
  ensureStorageHydrated();

  const lang = typeof getLangFn === 'function' ? getLangFn() : 'en';
  const textNodes = collectTextNodes(rootEl);

  if (lang !== 'ar') {
    for (const node of textNodes) {
      const saved = originalNodeState.get(node);
      if (saved) {
        node.nodeValue = saved.raw;
      }
    }
    return;
  }

  const pendingNodes = [];
  const toFetch = [];

  for (const node of textNodes) {
    let saved = originalNodeState.get(node);
    if (!saved) {
      const raw = node.nodeValue || '';
      const leadMatch = raw.match(/^\s*/);
      const trailMatch = raw.match(/\s*$/);
      const key = normalizeKey(raw);
      if (!isTranslatableEnglish(key)) continue;
      saved = {
        raw,
        lead: leadMatch ? leadMatch[0] : '',
        trail: trailMatch ? trailMatch[0] : '',
        key
      };
      originalNodeState.set(node, saved);
    }

    // Ignore pure single-character punctuation remnants (like a standalone period after an email link)
    if (!isTranslatableEnglish(saved.key)) continue;

    const cached = memCacheAr.get(saved.key);
    if (cached) {
      node.nodeValue = `${saved.lead}${cached}${saved.trail}`;
    } else {
      pendingNodes.push({ node, saved });
      toFetch.push(saved.key);
    }
  }

  if (!toFetch.length) return;

  await fetchMissingTranslationsAr(toFetch);

  // Re-check active language before mutating DOM asynchronously
  if (typeof getLangFn === 'function' && getLangFn() !== 'ar') return;

  for (const { node, saved } of pendingNodes) {
    const translated = memCacheAr.get(saved.key);
    if (translated && node.isConnected) {
      node.nodeValue = `${saved.lead}${translated}${saved.trail}`;
    }
  }
}

/**
 * Ensures an array of project objects has Arabic translations populated in-memory
 * for any missing *Ar fields, deliverables, and industry tags.
 */
export async function ensureProjectsTranslatedInMemory(projects = []) {
  if (!Array.isArray(projects) || !projects.length) return false;
  ensureStorageHydrated();

  const missingTexts = [];
  const collectIfMissing = (enVal, arVal) => {
    const cleanEn = normalizeKey(enVal);
    if (cleanEn && !normalizeKey(arVal) && isTranslatableEnglish(cleanEn)) {
      const cached = memCacheAr.get(cleanEn);
      if (!cached) missingTexts.push(cleanEn);
    }
  };

  for (const p of projects) {
    if (!p) continue;
    collectIfMissing(p.titleEn, p.titleAr);
    collectIfMissing(p.summaryEn, p.summaryAr);
    collectIfMissing(p.challengeEn, p.challengeAr);
    collectIfMissing(p.solutionEn, p.solutionAr);
    collectIfMissing(p.resultEn, p.resultAr);
    collectIfMissing(p.industryCategory, p.industryCategoryAr);
    if (Array.isArray(p.deliverables)) {
      p.deliverables.forEach((d, idx) => {
        const existingAr = Array.isArray(p.deliverablesAr) ? p.deliverablesAr[idx] : '';
        collectIfMissing(d, existingAr);
      });
    }
  }

  if (missingTexts.length) {
    await fetchMissingTranslationsAr(missingTexts);
  }

  let mutated = false;
  const fillField = (obj, enKey, arKey) => {
    const cleanEn = normalizeKey(obj[enKey]);
    if (cleanEn && !normalizeKey(obj[arKey])) {
      const cached = memCacheAr.get(cleanEn);
      if (cached) {
        obj[arKey] = cached;
        mutated = true;
      }
    }
  };

  for (const p of projects) {
    if (!p) continue;
    fillField(p, 'titleEn', 'titleAr');
    fillField(p, 'summaryEn', 'summaryAr');
    fillField(p, 'challengeEn', 'challengeAr');
    fillField(p, 'solutionEn', 'solutionAr');
    fillField(p, 'resultEn', 'resultAr');
    fillField(p, 'industryCategory', 'industryCategoryAr');
    if (Array.isArray(p.deliverables) && p.deliverables.length) {
      const nextDelivAr = p.deliverables.map((d, idx) => {
        const existing = Array.isArray(p.deliverablesAr) ? p.deliverablesAr[idx] : '';
        if (existing && ARABIC_RE.test(existing)) return existing;
        const cached = memCacheAr.get(normalizeKey(d));
        if (cached) {
          mutated = true;
          return cached;
        }
        return existing || d;
      });
      p.deliverablesAr = nextDelivAr;
    }
  }

  return mutated;
}

/**
 * Runs auto-translation across all registered [data-auto-translate] containers.
 */
export async function syncAutoTranslatePage(getLangFn) {
  const containers = document.querySelectorAll('[data-auto-translate]');
  await Promise.all(
    Array.from(containers).map(el => autoTranslateElement(el, getLangFn))
  );
}
