/**
 * Smart voice-transcript parser, categorizer, and self-correction engine.
 * Works both locally (zero dependencies) and with Anthropic Claude API when a key is provided.
 */

export const INBOX_ID = '__inbox__';
export const DEFAULT_AI_MODEL = 'claude-haiku-4-5-20251001';

// Contextual synonym bank: ONLY activated when a user's custom area name/description
// already contains one of the anchor terms. Never creates or pre-populates areas.
const SYNONYM_GROUPS = [
  ['fitness', 'workout', 'workouts', 'gym', 'exercise', 'training', 'cardio', 'run', 'ran', 'running', 'jog', 'jogging', 'walk', 'walked', 'walking', 'steps', 'yoga', 'pilates', 'swim', 'swimming', 'cycling', 'bike', 'biking', 'lift', 'lifting', 'weights', 'stretch', 'stretching', 'hiit', 'sport', 'sports', 'weight', 'weigh', 'weighed', 'diet', 'calories', 'health', 'healthier', 'фитнес', 'тренировка', 'зал', 'бег', 'пробежка', 'ходьба', 'йога', 'спорт', 'вес'],
  ['study', 'studying', 'studied', 'learn', 'learning', 'learned', 'course', 'courses', 'class', 'classes', 'lecture', 'lectures', 'homework', 'assignment', 'exam', 'exams', 'quiz', 'revision', 'revise', 'flashcards', 'tutorial', 'research', 'textbook', 'notes', 'language', 'vocabulary', 'grammar', 'duolingo', 'lesson', 'lessons', 'ai', 'coding', 'programming', 'учеба', 'учёба', 'учил', 'учила', 'курс', 'лекция', 'экзамен', 'домашка', 'урок'],
  ['work', 'working', 'worked', 'job', 'office', 'meeting', 'meetings', 'email', 'emails', 'client', 'clients', 'project', 'projects', 'report', 'reports', 'presentation', 'slides', 'deadline', 'sprint', 'standup', 'slack', 'coding', 'code', 'review', 'interview', 'resume', 'cv', 'application', 'applications', 'networking', 'freelance', 'business', 'работа', 'работал', 'работала', 'встреча', 'созвон', 'проект', 'письма', 'отчет', 'отчёт'],
  ['personal', 'life', 'family', 'friend', 'friends', 'mom', 'dad', 'parents', 'partner', 'kids', 'call', 'called', 'dinner', 'lunch', 'coffee', 'party', 'birthday', 'social', 'errands', 'chores', 'cleaning', 'clean', 'cleaned', 'cooking', 'cook', 'cooked', 'laundry', 'groceries', 'shopping', 'journal', 'journaling', 'meditation', 'meditate', 'meditated', 'mindfulness', 'rest', 'selfcare', 'hobby', 'личные', 'семья', 'друзья', 'уборка', 'готовка', 'покупки', 'медитация'],
  ['read', 'reading', 'book', 'books', 'chapter', 'chapters', 'article', 'articles', 'novel', 'audiobook', 'kindle', 'чтение', 'читал', 'читала', 'книга'],
  ['write', 'writing', 'wrote', 'blog', 'post', 'posts', 'essay', 'story', 'stories', 'draft', 'newsletter', 'content', 'video', 'reel', 'tiktok', 'instagram', 'youtube', 'linkedin', 'branding', 'писал', 'писала', 'блог', 'пост', 'контент'],
  ['music', 'guitar', 'piano', 'violin', 'drums', 'sing', 'singing', 'song', 'songs', 'practice', 'practiced', 'practised', 'instrument', 'музыка', 'гитара', 'пианино'],
  ['art', 'draw', 'drawing', 'drew', 'sketch', 'sketching', 'paint', 'painting', 'design', 'illustration', 'рисование', 'рисовал', 'рисовала'],
  ['money', 'finance', 'finances', 'budget', 'budgeting', 'bills', 'taxes', 'savings', 'invest', 'investing', 'expenses', 'финансы', 'бюджет', 'деньги'],
  ['home', 'house', 'garden', 'gardening', 'cleaning', 'cooking', 'dishes', 'laundry', 'repair', 'tidy', 'tidying', 'дом', 'уборка', 'готовка']
];

const EN_ONES = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, couple: 2, three: 3, four: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19
};

const EN_TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90
};

const RU_NUMS = {
  'один': 1, 'одна': 1, 'одно': 1, 'одну': 1, 'два': 2, 'две': 2,
  'три': 3, 'четыре': 4, 'пять': 5, 'шесть': 6, 'семь': 7, 'восемь': 8,
  'девять': 9, 'десять': 10, 'пятнадцать': 15, 'двадцать': 20,
  'тридцать': 30, 'сорок': 40, 'пятьдесят': 50, 'полтора': 1.5, 'полторы': 1.5
};

const NUM_WORD_PATTERN =
  '(?:\\d+(?:[.,]\\d+)?|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?|nineteen|eighteen|seventeen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|ten|nine|eight|seven|six|five|four|three|two|one|zero|a\\s+couple\\s+of|couple\\s+of|an|a|полтора|полторы|пятьдесят|сорок|тридцать|двадцать|пятнадцать|десять|девять|восемь|семь|шесть|пять|четыре|три|две|два|одну|одно|одна|один)';

const HOUR_UNIT = '(?:hours|hour|hrs|hr|h|часов|часа|час|ч)(?![\\p{L}])';
const MIN_UNIT = '(?:minutes|minute|mins|min|минуты|минуту|минут|мин)(?![\\p{L}])';

const COMPOUND_HM_RE = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*${HOUR_UNIT}\\s*(?:and\\s+|и\\s+|,\\s*)?(${NUM_WORD_PATTERN})\\s*${MIN_UNIT}`,
  'giu'
);
const NUM_AND_HALF_H_RE = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s+and\\s+a\\s+half\\s+${HOUR_UNIT}`,
  'giu'
);
const HOUR_AND_HALF_RE = /(?:^|[^\p{L}\p{N}])(?:(?:an?|one)\s+hour\s+and\s+a\s+half|полтора\s+часа)(?![\p{L}\p{N}])/giu;
const HALF_HOUR_RE = /(?:^|[^\p{L}\p{N}])(?:(?:a\s+)?half\s+(?:an\s+)?hour|полчаса)(?![\p{L}\p{N}])/giu;
const QUARTER_HOUR_RE = /(?:^|[^\p{L}\p{N}])(?:(?:a\s+)?quarter\s+(?:of\s+an\s+)?hour|четверть\s+часа)(?![\p{L}\p{N}])/giu;
const SIMPLE_HOUR_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*${HOUR_UNIT}`, 'giu');
const SIMPLE_MIN_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*${MIN_UNIT}`, 'giu');
const BARE_HOUR_RU_RE = /(?:^|[^\p{L}\p{N}])час(?![\p{L}])/giu;
const WEIGHT_RE = /(\d+(?:[.,]\d+)?)\s*(?:kg|kilos?|kilograms?|кг)(?![\p{L}])/iu;

const STOP_WORDS = new Set([
  'i', 'me', 'my', 'we', 'our', 'you', 'it', 'its', 'that', 'this', 'these', 'those',
  'a', 'an', 'the', 'and', 'or', 'but', 'so', 'then', 'also', 'too', 'just', 'only',
  'for', 'of', 'to', 'in', 'on', 'at', 'by', 'with', 'from', 'about', 'around', 'into',
  'did', 'do', 'does', 'done', 'doing', 'was', 'were', 'is', 'am', 'are', 'be', 'been',
  'had', 'have', 'has', 'got', 'went', 'go', 'going', 'spent', 'spend', 'made', 'make',
  'today', 'yesterday', 'morning', 'afternoon', 'evening', 'night', 'earlier', 'later',
  'oh', 'um', 'uh', 'hmm', 'well', 'like', 'actually', 'sorry', 'oops', 'wait', 'no', 'nope',
  'not', 'didnt', 'wasnt', 'mean', 'meant', 'instead', 'actually', 'change', 'update', 'fix',
  'hour', 'hours', 'hr', 'hrs', 'minute', 'minutes', 'min', 'mins', 'half', 'quarter',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'some', 'bit', 'really', 'very',
  'я', 'и', 'в', 'на', 'по', 'за', 'с', 'у', 'к', 'не', 'нет', 'ой', 'точнее', 'вернее',
  'сегодня', 'утром', 'вечером', 'час', 'часа', 'часов', 'минут', 'минуты', 'мин', 'делал', 'делала', 'было'
]);

const CORRECTION_START_RE =
  /^(?:(?:oh|uh|um|well|wait|hold on|hang on|oops|whoops|actually|no|nope|sorry|my bad|scratch that|never\s*mind|i mean|i meant|make that|make it|change that|change it|update that|update it|correction|нет|ой|подожди|точнее|то есть|вернее|исправь)[\s,.;:!-]*)+/iu;

const CORRECTION_ANY_RE =
  /(?:^|[\s,.;:!-])(?:oh\s+sorry|sorry|oops|whoops|my\s+bad|actually|wait|hold\s+on|no|nope|i\s+mean|i\s+meant|scratch\s+that|never\s*mind|make\s+that|make\s+it|change\s+(?:that|it|my)|update\s+(?:that|it|my)|instead\s+of|rather\s+than|нет|ой|точнее|то\s+есть|вернее|исправь)(?=[\s,.;:!-]|$)/iu;

const NEGATION_RE =
  /(?:^|[\s,.;:!-])(?:i\s+didn['’]?t(?:\s+actually)?|didn['’]?t|did\s+not|wasn['’]?t|was\s+not|weren['’]?t|not\s+(?:an?|one|two|three|four|five|\d|really)|never\s+did|no\s+i\s+didn['’]?t|не\s+делал[аи]?|не\s+было|не\s+занимал[асьи]+)(?=[\s,.;:!-]|$)/iu;

const DELETE_INTENT_RE =
  /(?:^|[\s,.;:!-])(?:remove|delete|cancel|scratch|drop|clear|forget|undo|удали|убери|отмени)(?=[\s,.;:!-]|$)/iu;

const REPLACEMENT_LEAD_RE =
  /^(?:it\s+was|it['’]s|that\s+was|that['’]s|should\s+be|make\s+(?:it|that)|more\s+like|closer\s+to|rather|instead|turned\s+out\s+to\s+be|was\s+actually|было|это\s+было)\b/iu;

/**
 * Checks whether the transcript ends with the trigger word "sorted"
 * (optionally preceded by "all" / "that's" / "i'm" and followed by punctuation).
 */
export function stripTriggerWord(transcript) {
  const raw = String(transcript || '');
  const triggerRe = /(?:^|[\s,.;:!?-]+)(?:(?:all|that['’]?s|it['’]?s|i['’]?m|we['’]?re)\s+)?sorted[\s.,!?…]*$/iu;
  if (!triggerRe.test(raw)) {
    return { triggered: false, text: raw.trim() };
  }
  const cleaned = raw.replace(triggerRe, '').replace(/[\s,;:]+$/, '').trim();
  return { triggered: true, text: cleaned };
}

/**
 * Parses an English/Russian number word or numeric string into a float.
 */
export function parseNumberWord(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase().replace(/,/g, '.');
  if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
  if (s === 'a couple of' || s === 'couple of') return 2;
  if (s in EN_ONES) return EN_ONES[s];
  if (s in EN_TENS) return EN_TENS[s];
  if (s in RU_NUMS) return RU_NUMS[s];
  const parts = s.split(/[\s-]+/);
  if (parts.length === 2 && parts[0] in EN_TENS && parts[1] in EN_ONES) {
    return EN_TENS[parts[0]] + EN_ONES[parts[1]];
  }
  return null;
}

/**
 * Extracts all duration mentions (in minutes) along with their character spans.
 */
export function extractAllDurations(text) {
  const s = String(text || '');
  const found = [];
  const covered = [];

  const overlaps = (start, end) => covered.some(([a, b]) => start < b && end > a);
  const addMatch = (start, end, minutes, raw) => {
    if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return;
    let adjStart = start;
    let adjRaw = raw;
    if (adjRaw && /^[^\p{L}\p{N}]/u.test(adjRaw)) {
      adjStart += 1;
      adjRaw = adjRaw.slice(1);
    }
    if (overlaps(adjStart, end)) return;
    covered.push([adjStart, end]);
    found.push({ start: adjStart, end, min: Math.round(minutes), raw: adjRaw });
  };

  // 1. Compound "X hours and Y minutes"
  for (const m of s.matchAll(COMPOUND_HM_RE)) {
    const h = parseNumberWord(m[1]);
    const mn = parseNumberWord(m[2]);
    if (h != null && mn != null) {
      addMatch(m.index, m.index + m[0].length, h * 60 + mn, m[0]);
    }
  }

  // 2. "two and a half hours"
  for (const m of s.matchAll(NUM_AND_HALF_H_RE)) {
    const h = parseNumberWord(m[1]);
    if (h != null) {
      addMatch(m.index, m.index + m[0].length, (h + 0.5) * 60, m[0]);
    }
  }

  // 3. "an hour and a half" / "полтора часа"
  for (const m of s.matchAll(HOUR_AND_HALF_RE)) {
    addMatch(m.index, m.index + m[0].length, 90, m[0]);
  }

  // 4. "half an hour" / "полчаса"
  for (const m of s.matchAll(HALF_HOUR_RE)) {
    addMatch(m.index, m.index + m[0].length, 30, m[0]);
  }

  // 5. "quarter of an hour"
  for (const m of s.matchAll(QUARTER_HOUR_RE)) {
    addMatch(m.index, m.index + m[0].length, 15, m[0]);
  }

  // 6. Simple hours: "2 hours", "two hours", "an hour", "1.5h"
  for (const m of s.matchAll(SIMPLE_HOUR_RE)) {
    const numStr = m[1];
    const v = parseNumberWord(numStr);
    if (v != null) {
      const offset = m[0].indexOf(numStr);
      const start = m.index + Math.max(0, offset);
      addMatch(start, m.index + m[0].length, v * 60, m[0].slice(Math.max(0, offset)));
    }
  }

  // 7. Simple minutes: "30 minutes", "forty-five mins"
  for (const m of s.matchAll(SIMPLE_MIN_RE)) {
    const numStr = m[1];
    const v = parseNumberWord(numStr);
    if (v != null) {
      const offset = m[0].indexOf(numStr);
      const start = m.index + Math.max(0, offset);
      addMatch(start, m.index + m[0].length, v, m[0].slice(Math.max(0, offset)));
    }
  }

  // 8. Bare Russian "час"
  for (const m of s.matchAll(BARE_HOUR_RU_RE)) {
    const start = m.index + m[0].toLowerCase().indexOf('час');
    addMatch(start, m.index + m[0].length, 60, 'час');
  }

  found.sort((a, b) => a.start - b.start);
  return found;
}

export function extractDuration(text) {
  const all = extractAllDurations(text);
  return all.length ? all[all.length - 1].min : null;
}

export function extractWeight(text) {
  const m = String(text || '').match(WEIGHT_RE);
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
}

export const UNIT_PRESETS = ['kg', 'min', 'km', 'g', 'pages', 'glasses'];

const UNIT_ALIAS_MAP = {
  kg: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', 'кг': 'kg',
  km: 'km', kms: 'km', kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km', 'км': 'km',
  g: 'g', gr: 'g', gram: 'g', grams: 'g', 'г': 'g', 'гр': 'g', 'грамм': 'g', 'грамма': 'g', 'граммов': 'g',
  page: 'pages', pages: 'pages', pg: 'pages', pgs: 'pages', 'стр': 'pages', 'страница': 'pages', 'страницы': 'pages', 'страниц': 'pages', 'страницу': 'pages',
  glass: 'glasses', glasses: 'glasses', cup: 'glasses', cups: 'glasses', 'стакан': 'glasses', 'стакана': 'glasses', 'стаканов': 'glasses',
  min: 'min', mins: 'min', minute: 'min', minutes: 'min', 'мин': 'min', 'минута': 'min', 'минуты': 'min', 'минут': 'min'
};

export function normalizeUnit(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  return UNIT_ALIAS_MAP[clean] || clean.slice(0, 18);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const GENERIC_UNIT_PATTERNS = [
  { unit: 'kg', re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*(?:kg|kilos?|kilograms?|кг)(?![\\p{L}])`, 'iu') },
  { unit: 'km', re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*(?:kms?|kilomet(?:er|re)s?|км)(?![\\p{L}])`, 'iu') },
  { unit: 'pages', re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*(?:pages?|pgs?|стр\\.?|страниц[уыа]?)(?![\\p{L}])`, 'iu') },
  { unit: 'glasses', re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*(?:glass(?:es)?|cups?|стакан(?:а|ов)?)(?![\\p{L}])`, 'iu') },
  { unit: 'g', re: new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*(?:grams?|gr|g|грамм(?:а|ов)?|гр)(?![\\p{L}])`, 'iu') }
];

/**
 * Extracts a numeric measurement & unit from natural speech/text
 * (supports preset units kg, km, g, pages, glasses, min plus any custom area units).
 */
export function extractNumericMetric(text, areas = []) {
  const s = String(text || '');
  if (!s.trim()) return null;

  // 1. Check any custom units defined on user's Focus Areas first (excluding min which is handled via duration)
  const customUnits = [];
  for (const a of (areas || [])) {
    const u = a?.metric?.enabled && a.metric.unit ? String(a.metric.unit).trim() : '';
    if (u && !['min', 'kg', 'km', 'g', 'pages', 'glasses'].includes(normalizeUnit(u))) {
      customUnits.push(u);
    }
  }
  for (const custom of customUnits) {
    const base = escapeRegExp(custom);
    const singular = custom.endsWith('s') && custom.length > 2 ? escapeRegExp(custom.slice(0, -1)) : null;
    const unitAlt = singular ? `(?:${base}|${singular})` : base;
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s*${unitAlt}(?![\\p{L}])`, 'iu');
    const m = s.match(re);
    if (m) {
      const val = parseNumberWord(m[1]);
      if (val != null && Number.isFinite(val) && val > 0) {
        return { value: Math.round(val * 100) / 100, unit: custom, raw: m[0].trim() };
      }
    }
  }

  // 2. Check built-in preset non-duration units
  for (const { unit, re } of GENERIC_UNIT_PATTERNS) {
    const m = s.match(re);
    if (m) {
      const val = parseNumberWord(m[1]);
      if (val != null && Number.isFinite(val) && val > 0) {
        return { value: Math.round(val * 100) / 100, unit, raw: m[0].trim() };
      }
    }
  }

  return null;
}

export function formatDateKeyLocal(dateObj) {
  const d = dateObj instanceof Date ? dateObj : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseDateKeyLocal(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    return now;
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

export function shiftDateKey(baseKey, deltaDays) {
  const d = parseDateKeyLocal(baseKey);
  d.setDate(d.getDate() + deltaDays);
  return formatDateKeyLocal(d);
}

const WEEKDAY_INDEX = {
  sunday: 0, sun: 0, 'воскресенье': 0, zondag: 0, domingo: 0, sonntag: 0, dimanche: 0,
  monday: 1, mon: 1, 'понедельник': 1, maandag: 1, lunes: 1, montag: 1, lundi: 1,
  tuesday: 2, tue: 2, tues: 2, 'вторник': 2, dinsdag: 2, martes: 2, dienstag: 2, mardi: 2,
  wednesday: 3, wed: 3, 'среду': 3, 'среда': 3, woensdag: 3, 'miércoles': 3, miercoles: 3, mittwoch: 3, mercredi: 3,
  thursday: 4, thu: 4, thurs: 4, 'четверг': 4, donderdag: 4, jueves: 4, donnerstag: 4, jeudi: 4,
  friday: 5, fri: 5, 'пятницу': 5, 'пятница': 5, vrijdag: 5, viernes: 5, freitag: 5, vendredi: 5,
  saturday: 6, sat: 6, 'субботу': 6, 'суббота': 6, zaterdag: 6, 'sábado': 6, sabado: 6, samstag: 6, samedi: 6
};

const TEMPORAL_DAY_BEFORE_YESTERDAY_RE =
  /(?:^|[^\p{L}])(?:(?:the\s+)?day\s+before\s+yesterday|позавчера|eergisteren|anteayer|vorgestern|avant[\s-]hier)(?![\p{L}])/iu;

const TEMPORAL_YESTERDAY_RE =
  /(?:^|[^\p{L}])(?:yesterday(?:\s+(?:morning|afternoon|evening|night))?|last\s+night|вчера(?:\s+(?:утром|днём|днем|вечером|ночью))?|прошлой\s+ночью|gisteren|gisteravond|ayer|anoche|gestern|gestern\s+abend|hier|hier\s+soir)(?![\p{L}])/iu;

const TEMPORAL_TODAY_RE =
  /(?:^|[^\p{L}])(?:today|this\s+(?:morning|afternoon|evening)|tonight|сегодня|vandaag|hoy|heute|aujourd['’]?hui)(?![\p{L}])/iu;

const TEMPORAL_DAYS_AGO_RE = new RegExp(
  `(?:^|[^\\p{L}\\p{N}])(${NUM_WORD_PATTERN})\\s+(?:days?\\s+ago|дн(?:я|ей)\\s+назад|dagen\\s+geleden|d[ií]as\\s+atr[aá]s|vor\\s+\\d+\\s+tagen)(?![\\p{L}])`,
  'iu'
);

const TEMPORAL_WEEKDAY_RE =
  /(?:^|[^\p{L}])(?:(?:on|last|в|во|op|el|am)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)(?![\p{L}])/iu;

/**
 * Detects natural temporal cues ("yesterday", "last night", "2 days ago", "on Monday")
 * and returns the resolved YYYY-MM-DD date, offset, and cleaned text with the cue removed.
 */
export function extractTemporalDate(text, todayKey = formatDateKeyLocal(new Date())) {
  const s = String(text || '');
  const baseKey = todayKey || formatDateKeyLocal(new Date());

  let m = s.match(TEMPORAL_DAY_BEFORE_YESTERDAY_RE);
  if (m) {
    return {
      date: shiftDateKey(baseKey, -2),
      offsetDays: -2,
      explicit: true,
      label: '2 days ago',
      cleaned: s.replace(TEMPORAL_DAY_BEFORE_YESTERDAY_RE, ' ').replace(/\s+/g, ' ').trim()
    };
  }

  m = s.match(TEMPORAL_DAYS_AGO_RE);
  if (m) {
    const n = Math.round(parseNumberWord(m[1]) || 0);
    if (n >= 1 && n <= 30) {
      return {
        date: shiftDateKey(baseKey, -n),
        offsetDays: -n,
        explicit: true,
        label: n === 1 ? 'yesterday' : `${n} days ago`,
        cleaned: s.replace(TEMPORAL_DAYS_AGO_RE, ' ').replace(/\s+/g, ' ').trim()
      };
    }
  }

  m = s.match(TEMPORAL_YESTERDAY_RE);
  if (m) {
    return {
      date: shiftDateKey(baseKey, -1),
      offsetDays: -1,
      explicit: true,
      label: /last\s+night|прошлой\s+ночью|anoche|hier\s+soir/iu.test(m[0]) ? 'last night' : 'yesterday',
      cleaned: s.replace(TEMPORAL_YESTERDAY_RE, ' ').replace(/\s+/g, ' ').trim()
    };
  }

  m = s.match(TEMPORAL_TODAY_RE);
  if (m) {
    return {
      date: baseKey,
      offsetDays: 0,
      explicit: true,
      label: 'today',
      cleaned: s.replace(TEMPORAL_TODAY_RE, ' ').replace(/\s+/g, ' ').trim()
    };
  }

  m = s.match(TEMPORAL_WEEKDAY_RE);
  if (m) {
    const targetDay = WEEKDAY_INDEX[m[1].toLowerCase()];
    if (targetDay != null) {
      const ref = parseDateKeyLocal(baseKey);
      const curDay = ref.getDay();
      let diff = (curDay - targetDay + 7) % 7;
      if (diff === 0) diff = 7;
      return {
        date: shiftDateKey(baseKey, -diff),
        offsetDays: -diff,
        explicit: true,
        label: m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase(),
        cleaned: s.replace(TEMPORAL_WEEKDAY_RE, ' ').replace(/\s+/g, ' ').trim()
      };
    }
  }

  return { date: null, offsetDays: null, explicit: false, label: null, cleaned: s.trim() };
}

const LOW_ENERGY_RE =
  /(?:^|[^\p{L}])(?:exhausted|really\s+tired|so\s+tired|tired|drained|burnt\s+out|burned\s+out|low\s+energy|no\s+energy|sleepy|fatigued|wiped\s+out|stressed|overwhelmed|anxious|rough\s+day|hard\s+day|tough\s+day|long\s+day|sick|headache|feeling\s+low|resting\s+day|rest\s+day|too\s+tired|didn'?t\s+have\s+energy|skipped\s+today|устал[аи]?|выгорел[аи]?|нет\s+сил|мало\s+сил|стресс|тяж[её]лый\s+день|moe|uitgeput|cansad[oa]|agotad[oa]|m[uü]de|ersch[oö]pft|fatigu[eé]e?|[eé]puis[eé]e?|шаршадым)(?![\p{L}])/iu;

const HIGH_ENERGY_RE =
  /(?:^|[^\p{L}])(?:energized|energised|full\s+of\s+energy|high\s+energy|so\s+much\s+energy|pumped|feeling\s+(?:great|amazing|strong|awesome|energized|fantastic)|super\s+productive|crushed\s+it|great\s+energy|strong\s+day|полон\s+сил|полна\s+сил|много\s+энергии|бодр(?:ый|ая|о)|vol\s+energie|con\s+mucha\s+energ[ií]a|voller\s+energie|plein\s+d'[\u00e9e]nergie)(?![\p{L}])/iu;

const STEADY_ENERGY_RE =
  /(?:^|[^\p{L}])(?:steady\s+(?:day|energy)|feeling\s+(?:steady|calm|okay|ok|balanced|peaceful)|calm\s+day|balanced\s+day|normal\s+energy|спокойный\s+день|ровно|rustige\s+dag|tranquil[oa])(?![\p{L}])/iu;

/**
 * Infers quiet daily energy level ('low' | 'steady' | 'high' | null) from natural wording & tone.
 */
export function inferEnergyLevel(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (LOW_ENERGY_RE.test(s)) return 'low';
  if (HIGH_ENERGY_RE.test(s)) return 'high';
  if (STEADY_ENERGY_RE.test(s)) return 'steady';
  return null;
}

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length > 1);
}

function stem(word) {
  if (word.length <= 4) return word;
  return word.replace(/(?:ing|ed|es|s)$/u, '').slice(0, 6);
}

/**
 * Builds weighted keyword set for a single user-defined focus area.
 * Punctuation is properly stripped, and contextual synonyms are added ONLY
 * when the area's own name/description matches a known topic group.
 */
export function buildAreaKeywords(area) {
  const nameTokens = tokenize(area.name || '');
  const descTokens = tokenize(area.description || '');
  const direct = new Set([...nameTokens, ...descTokens]);
  const directStems = new Set([...direct].map(stem));
  const synonyms = new Set();
  const synonymStems = new Set();

  for (const group of SYNONYM_GROUPS) {
    const groupStems = group.map(stem);
    const overlaps = [...direct].some(t => group.includes(t)) ||
      [...directStems].some(st => st.length >= 4 && groupStems.includes(st));
    if (overlaps) {
      for (const word of group) {
        if (!direct.has(word)) {
          synonyms.add(word);
          synonymStems.add(stem(word));
        }
      }
    }
  }

  return { direct, directStems, synonyms, synonymStems };
}

/**
 * Computes Levenshtein edit distance between two short words (for misheard voice transcripts).
 */
export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  if (Math.abs(m - n) > 2) return Math.abs(m - n);
  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function isFuzzyMatch(word, target) {
  if (word.length < 4 || target.length < 4) return false;
  const maxDist = Math.min(word.length, target.length) >= 7 ? 2 : 1;
  return levenshtein(word, target) <= maxDist;
}

/**
 * Scores a text snippet against all user-defined focus areas,
 * supporting exact tokens, stems, contextual synonyms, and fuzzy speech-typo matching.
 */
export function matchArea(text, areas) {
  if (!Array.isArray(areas) || !areas.length) return { areaId: null, score: 0 };
  const tokens = tokenize(text).filter(t => !STOP_WORDS.has(t));
  if (!tokens.length) return { areaId: null, score: 0 };
  const tokenSet = new Set(tokens);

  const metricHit = extractNumericMetric(text, areas);
  const metricUnitNorm = metricHit ? normalizeUnit(metricHit.unit) : '';

  let bestId = null;
  let bestScore = 0;

  for (const area of areas) {
    const kw = buildAreaKeywords(area);
    const directArr = [...kw.direct];
    const synArr = [...kw.synonyms];
    let score = 0;

    for (const t of tokenSet) {
      const st = stem(t);
      if (kw.direct.has(t)) {
        score += 3;
      } else if (st.length >= 4 && kw.directStems.has(st)) {
        score += 2.2;
      } else if (kw.synonyms.has(t)) {
        score += 1.6;
      } else if (st.length >= 4 && kw.synonymStems.has(st)) {
        score += 1.2;
      } else if (directArr.some(w => isFuzzyMatch(t, w))) {
        score += 1.4;
      } else if (synArr.some(w => isFuzzyMatch(t, w))) {
        score += 1.0;
      }
    }

    // Boost score when the user spoke a number with the exact unit this focus area tracks
    if (metricUnitNorm) {
      const tracksUnit =
        (area.metric?.enabled && normalizeUnit(area.metric.unit) === metricUnitNorm) ||
        (metricUnitNorm === 'kg' && area.tracksWeight);
      if (tracksUnit) {
        score += 2.2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = area.id;
    }
  }

  return bestScore >= 1 ? { areaId: bestId, score: bestScore } : { areaId: null, score: 0 };
}

/**
 * Splits a transcript into speech clauses while preserving compound durations
 * ("1 hour and 30 minutes", "one and a half hours") and ellipsis boundaries.
 */
function splitClauses(transcript) {
  let s = String(transcript || '').trim();
  if (!s) return [];

  // Normalize ellipsis & dashes into clean pause separators
  s = s.replace(/\.{2,}|…|\s+[—–-]\s+/g, ' |PAUSE| ');

  // Temporarily protect "and" inside compound durations so we don't split "1 hour and 30 minutes"
  const protectedChunks = [];
  const protect = (re) => {
    s = s.replace(re, (match) => {
      const idx = protectedChunks.length;
      protectedChunks.push(match);
      return `@@DUR${idx}@@`;
    });
  };
  protect(COMPOUND_HM_RE);
  protect(NUM_AND_HALF_H_RE);
  protect(HOUR_AND_HALF_RE);

  // Split on pause markers, sentence punctuation, commas, semicolons, newlines, and top-level conjunctions
  const rawParts = s.split(
    /\s*\|PAUSE\|\s*|(?:\.(?=\s|$)|!(?=\s|$)|\?(?=\s|$)|,(?=\s|$)|;|\n)+|\s+(?:and\s+then|and\s+also|and|then|plus|also|but|и\s+ещё|и\s+еще|и|потом|а\s+еще|а\s+ещё|но)\s+/iu
  );

  return rawParts
    .map(part => part.replace(/@@DUR(\d+)@@/g, (_, i) => protectedChunks[Number(i)]).trim())
    .filter(Boolean);
}

/**
 * Strips leading correction/filler prefixes and trailing punctuation,
 * optionally stripping duration phrases so updated entries don't keep stale numbers.
 */
function cleanActivityText(text, { stripDurations = false } = {}) {
  let s = String(text || '').trim();
  s = s.replace(CORRECTION_START_RE, '').trim();
  s = s.replace(/^(?:and|then|also|so|but|well|just|i\s+also|i\s+just)\s+/iu, '').trim();
  s = s.replace(/^(?:i\s+)?forgot\s+to\s+(?:log|add|record|track)\s+(?:my\s+)?/iu, '').trim();
  s = s.replace(/^(?:update|change|fix|set)\s+(?:my\s+)?/iu, '').trim();

  if (stripDurations) {
    const durs = extractAllDurations(s);
    for (let i = durs.length - 1; i >= 0; i--) {
      const { start, end } = durs[i];
      const before = s.slice(0, start).replace(/\s+(?:for|of|about|around|to|was|is|were|from|на|за)\s*$/iu, ' ');
      const after = s.slice(end).replace(/^\s*(?:of)\b/iu, ' ');
      s = (before + ' ' + after).replace(/\s+/g, ' ').trim();
    }
  }

  s = s.replace(/^[\s,.;:!-]+|[\s,.;:!-]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SUGGEST_IGNORE_VERBS = new Set([
  'practised', 'practiced', 'practice', 'practise', 'played', 'play', 'playing',
  'watched', 'watch', 'listened', 'listen', 'finished', 'completed', 'started',
  'worked', 'tried', 'attended', 'took', 'taking', 'called', 'talked', 'spoke',
  'drank', 'drink', 'ate', 'eat', 'weighed', 'weigh', 'forgot', 'logged', 'log'
]);

/**
 * Produces a concise suggested focus-area name for an Inbox item.
 */
export function suggestAreaName(text) {
  const cleaned = cleanActivityText(text, { stripDurations: true });
  const baseWords = tokenize(cleaned).filter(w => !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  const filtered = baseWords.filter(w => !SUGGEST_IGNORE_VERBS.has(w));
  const words = filtered.length ? filtered : baseWords;
  if (!words.length) return 'General';
  // Prefer noun-like or meaningful words (up to 2 words)
  const picked = words.slice(0, 2).map(w => w.charAt(0).toUpperCase() + w.slice(1));
  return picked.join(' ');
}

const COLD_START_CATALOG = [
  {
    match: /fit|gym|work\s*out|run|ran|walk|jog|yoga|pilates|swim|cycl|bike|lift|stretch|exercise|sport|train|тренир|фитнес|бег|йог/i,
    area: { name: 'Movement', icon: '🏃', color: '#0f766e', description: 'workout, gym, walk, run, yoga, stretching', goalDays: 3, metric: { enabled: true, unit: 'min', mode: 'sum', target: 30 } }
  },
  {
    match: /weigh|weight|kg|kilo|body|вес/i,
    area: { name: 'Body Weight', icon: '⚖️', color: '#0891b2', description: 'weight, weigh-in, kg', goalDays: 3, metric: { enabled: true, unit: 'kg', mode: 'latest', target: null } }
  },
  {
    match: /water|hydrat|glass|drink|drank|вода|стакан/i,
    area: { name: 'Hydration', icon: '💧', color: '#2563eb', description: 'water, glasses, hydration', goalDays: 5, metric: { enabled: true, unit: 'glasses', mode: 'sum', target: 8 } }
  },
  {
    match: /read|book|page|novel|chapter|kindle|article|читал|книг/i,
    area: { name: 'Reading', icon: '📖', color: '#d97706', description: 'reading, books, pages, articles', goalDays: 4, metric: { enabled: true, unit: 'pages', mode: 'sum', target: 20 } }
  },
  {
    match: /study|learn|course|class|lecture|homework|exam|language|duolingo|code|coding|учеб|учил|курс/i,
    area: { name: 'Study & Learning', icon: '📚', color: '#4f46e5', description: 'study, course, practice, language, learning', goalDays: 4, metric: { enabled: true, unit: 'min', mode: 'sum', target: 45 } }
  },
  {
    match: /work|job|meeting|email|project|client|focus|deep\s+work|работ|проект|встреч/i,
    area: { name: 'Deep Work', icon: '💼', color: '#2563eb', description: 'work, focus, project, meetings, tasks', goalDays: 5, metric: { enabled: true, unit: 'min', mode: 'sum', target: 90 } }
  },
  {
    match: /meditat|breath|mindful|journal|rest|sleep|nap|relax|self[\s-]?care|медитац|отдых|сон/i,
    area: { name: 'Mindful Rest', icon: '🌿', color: '#16a34a', description: 'meditation, breathing, journal, rest, sleep', goalDays: 4, metric: { enabled: false, unit: '', mode: 'sum', target: null } }
  },
  {
    match: /protein|meal|cook|food|nutrition|salad|eat|ate|готов|еда|белок/i,
    area: { name: 'Nourishment', icon: '🍳', color: '#ea580c', description: 'cooking, meals, protein, nutrition', goalDays: 5, metric: { enabled: true, unit: 'g', mode: 'sum', target: null } }
  }
];

const COLD_START_COMPLEMENTS = [
  { name: 'Movement', icon: '🏃', color: '#0f766e', description: 'walk, workout, yoga, stretching', goalDays: 3, metric: { enabled: true, unit: 'min', mode: 'sum', target: 30 } },
  { name: 'Mindful Rest', icon: '🌿', color: '#16a34a', description: 'rest, breathing, journal, unwind', goalDays: 4, metric: { enabled: false, unit: '', mode: 'sum', target: null } },
  { name: 'Reading', icon: '📖', color: '#d97706', description: 'books, articles, pages', goalDays: 4, metric: { enabled: true, unit: 'pages', mode: 'sum', target: 15 } },
  { name: 'Deep Work', icon: '💼', color: '#2563eb', description: 'focus, work, creative projects', goalDays: 4, metric: { enabled: false, unit: '', mode: 'sum', target: null } }
];

/**
 * Generates 2–4 clean Focus Area suggestions tailored to a first-time user's spoken/typed log.
 */
export function suggestAreasFromTranscript(transcript, ops = []) {
  const suggestions = [];
  const seen = new Set();
  const palette = ['#0f766e', '#2563eb', '#16a34a', '#d97706', '#0891b2', '#ea580c', '#4f46e5'];

  const pushSuggestion = (item, fromUser = true) => {
    const key = String(item.name || '').trim().toLowerCase();
    if (!key || seen.has(key) || suggestions.length >= 4) return;
    seen.add(key);
    suggestions.push({
      name: item.name,
      icon: item.icon || '✨',
      color: item.color || palette[suggestions.length % palette.length],
      description: item.description || '',
      goalDays: item.goalDays ?? 3,
      metric: item.metric ? { ...item.metric } : { enabled: false, unit: '', mode: 'sum', target: null },
      fromUser
    });
  };

  // 1. Match each parsed operation to a tailored area suggestion
  for (const op of (ops || [])) {
    const sample = `${op.text || ''} ${op.suggestedAreaName || ''} ${op.metricUnit || ''}`;
    const catalogHit = COLD_START_CATALOG.find(entry => entry.match.test(sample));
    if (catalogHit) {
      const cloned = {
        ...catalogHit.area,
        metric: { ...catalogHit.area.metric }
      };
      // Honor explicit unit spoken by the user (e.g. "ran 5 km" -> km instead of min)
      if (op.metricUnit && op.metricValue != null) {
        cloned.metric = {
          enabled: true,
          unit: op.metricUnit,
          mode: op.metricUnit === 'kg' ? 'latest' : 'sum',
          target: op.metricUnit === 'kg' ? null : cloned.metric.target
        };
      }
      pushSuggestion(cloned, true);
    } else {
      const name = (op.suggestedAreaName || suggestAreaName(op.text || '')).trim();
      if (name && name !== 'General') {
        const hasUnit = Boolean(op.metricUnit && op.metricValue != null);
        pushSuggestion({
          name,
          icon: '✨',
          color: palette[suggestions.length % palette.length],
          description: name.toLowerCase(),
          goalDays: 3,
          metric: hasUnit
            ? { enabled: true, unit: op.metricUnit, mode: op.metricUnit === 'kg' ? 'latest' : 'sum', target: null }
            : (op.min ? { enabled: true, unit: 'min', mode: 'sum', target: null } : { enabled: false, unit: '', mode: 'sum', target: null })
        }, true);
      }
    }
  }

  // 2. Also scan full transcript for any catalog cue if ops didn't yield enough
  if (suggestions.length < 2 && transcript) {
    for (const entry of COLD_START_CATALOG) {
      if (entry.match.test(transcript)) {
        pushSuggestion(entry.area, true);
      }
    }
  }

  // 3. Pad gently to at least 2–3 calm balanced suggestions so new users can build a space in 1 click
  for (const comp of COLD_START_COMPLEMENTS) {
    if (suggestions.length >= 3) break;
    pushSuggestion(comp, false);
  }

  return suggestions.slice(0, 4);
}

function hasMeaningfulContent(text) {
  const cleaned = cleanActivityText(text, { stripDurations: true });
  const words = tokenize(cleaned).filter(w => !STOP_WORDS.has(w));
  return words.length > 0;
}

/**
 * Handles inline self-correction within a single clause, e.g.:
 * - "I did fitness for 1 hour no 2 hours"
 * - "change fitness from 1 hour to 2 hours"
 * - "fitness was 2 hours not 1 hour"
 */
function resolveInlineCorrection(clause) {
  // Pattern 0: "not <dur1> <dur2>" / "actually not 1 hour 2 hours" / "not 1 hour it was 2 hours"
  const leadNotRe = /\bnot\s+(.+)$/iu;
  const ln = clause.match(leadNotRe);
  if (ln) {
    const afterNotDurs = extractAllDurations(ln[1]);
    if (afterNotDurs.length >= 2) {
      const prefix = clause.slice(0, ln.index).trim();
      return {
        text: prefix || clause.slice(ln.index + ln[0].length - afterNotDurs[afterNotDurs.length - 1].raw.length),
        min: afterNotDurs[afterNotDurs.length - 1].min,
        negatedMin: afterNotDurs[0].min,
        isCorrection: true
      };
    }
  }

  // Pattern 1: "from <dur1> to <dur2>"
  const fromToRe = /\bfrom\s+(.+?)\s+to\s+(.+)$/iu;
  const ft = clause.match(fromToRe);
  if (ft) {
    const oldMin = extractDuration(ft[1]);
    const newMin = extractDuration(ft[2]);
    if (oldMin != null && newMin != null) {
      const prefix = clause.slice(0, ft.index).trim();
      return {
        text: prefix || clause,
        min: newMin,
        negatedMin: oldMin,
        isCorrection: true
      };
    }
  }

  // Pattern 2: "<something> not <dur>" / "<something> instead of <dur>"
  const notRe = /\b(?:not|instead\s+of|rather\s+than)\s+(.+)$/iu;
  const nm = clause.match(notRe);
  if (nm && nm.index > 0) {
    const before = clause.slice(0, nm.index).trim();
    const after = nm[1].trim();
    const keepMin = extractDuration(before);
    const dropMin = extractDuration(after);
    if (keepMin != null || dropMin != null) {
      return {
        text: before,
        min: keepMin,
        negatedMin: dropMin,
        isCorrection: true
      };
    }
  }

  // Pattern 3: two durations separated by a correction cue in the same clause
  const durs = extractAllDurations(clause);
  if (durs.length >= 2) {
    const first = durs[0];
    const last = durs[durs.length - 1];
    const between = clause.slice(first.end, last.start);
    if (CORRECTION_ANY_RE.test(between) || /\b(?:to|into)\b/iu.test(between)) {
      const prefix = clause.slice(0, first.start).trim();
      return {
        text: prefix || clause.slice(last.start),
        min: last.min,
        negatedMin: first.min,
        isCorrection: true
      };
    }
  }

  return null;
}

/**
 * Finds the best matching existing entry from today for an update/delete operation.
 */
function findMatchingExisting(existingEntries, { areaId, negatedAreaId, negatedMin, text }) {
  if (!Array.isArray(existingEntries) || !existingEntries.length) return null;

  const targetArea = areaId || negatedAreaId || null;

  // 1. Exact area + exact negated duration match (strongest signal)
  if (targetArea && negatedMin != null) {
    for (let i = existingEntries.length - 1; i >= 0; i--) {
      const e = existingEntries[i];
      if (e.areaId === targetArea && Number(e.min) === negatedMin) return e;
    }
  }

  // 2. Exact area match (most recent entry in that area today)
  if (targetArea) {
    for (let i = existingEntries.length - 1; i >= 0; i--) {
      if (existingEntries[i].areaId === targetArea) return existingEntries[i];
    }
  }

  // 3. Exact negated duration match across any area today
  if (negatedMin != null) {
    const matches = existingEntries.filter(e => Number(e.min) === negatedMin);
    if (matches.length) return matches[matches.length - 1];
  }

  // 4. Token overlap with existing entry text
  const segTokens = new Set(tokenize(text).filter(w => !STOP_WORDS.has(w)));
  if (segTokens.size) {
    let best = null;
    let bestOverlap = 0;
    for (let i = existingEntries.length - 1; i >= 0; i--) {
      const e = existingEntries[i];
      const eTokens = tokenize(e.text).filter(w => !STOP_WORDS.has(w));
      const overlap = eTokens.filter(t => segTokens.has(t)).length;
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        best = e;
      }
    }
    if (best) return best;
  }

  // 5. Fallback: most recent entry logged today (for pronoun follow-ups like "sorry, it was 2 hours")
  return existingEntries[existingEntries.length - 1];
}

/**
 * Finds the best matching draft already parsed earlier in the SAME utterance.
 */
function findMatchingDraft(drafts, { areaId, negatedAreaId, negatedMin }) {
  if (!drafts.length) return -1;
  const targetArea = areaId || negatedAreaId || null;

  if (targetArea && negatedMin != null) {
    for (let i = drafts.length - 1; i >= 0; i--) {
      if (drafts[i].areaId === targetArea && drafts[i].min === negatedMin) return i;
    }
  }
  if (targetArea) {
    for (let i = drafts.length - 1; i >= 0; i--) {
      if (drafts[i].areaId === targetArea) return i;
    }
  }
  if (negatedMin != null) {
    for (let i = drafts.length - 1; i >= 0; i--) {
      if (drafts[i].min === negatedMin) return i;
    }
  }
  return drafts.length - 1;
}

function buildDisplayText(rawText, area, min, existingText) {
  const cleaned = cleanActivityText(rawText, { stripDurations: true });
  if (cleaned && hasMeaningfulContent(cleaned)) {
    // Strip leading "I " or "I did " for crisp log labels if helpful, while keeping natural phrasing
    const compact = cleaned.replace(/^I\s+(?:did|was|went|had)\s+/iu, '');
    return compact.charAt(0).toUpperCase() + compact.slice(1);
  }
  if (existingText) return existingText;
  if (area && area.name) return area.name;
  return min ? 'Activity' : 'Note';
}

/**
 * Local zero-dependency parser & self-correction engine.
 *
 * @param {string} transcript - Spoken or typed text (may still contain trailing "sorted")
 * @param {Array<{id:string, name:string, icon?:string, description?:string, tracksWeight?:boolean}>} areas
 * @param {Array<{id:string, areaId:string, text:string, min?:number|null, kg?:number|null}>} existingTodayEntries
 * @returns {Array<{action:'add'|'update'|'delete', targetId:string|null, areaId:string, suggestedAreaName?:string|null, text:string, min:number|null, kg:number|null, note?:string}>}
 */
export function parseTranscriptLocal(transcript, areas = [], existingTodayEntries = [], options = {}) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return [];

  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const defaultDate = options.activeDate || todayKey;

  const clauses = splitClauses(stripped);
  if (!clauses.length) return [];

  const areaById = new Map(areas.map(a => [a.id, a]));
  const operations = [];

  // Track inherited temporal date across clauses (e.g. "Yesterday I ran 5 km and read 20 pages")
  let inheritedDate = defaultDate;

  // Pre-analyze every clause so we can look ahead cleanly
  const analyzed = clauses.map((raw) => {
    const temp = extractTemporalDate(raw, todayKey);
    if (temp.explicit && temp.date) {
      inheritedDate = temp.date;
    }
    const clauseDate = temp.explicit && temp.date ? temp.date : inheritedDate;
    const withoutTemporal = temp.explicit ? (temp.cleaned || raw) : raw;

    const inline = resolveInlineCorrection(withoutTemporal);
    const effectiveRaw = inline ? inline.text : withoutTemporal;
    const min = inline && inline.min != null ? inline.min : extractDuration(effectiveRaw);
    const metricHit = extractNumericMetric(effectiveRaw, areas);
    const kg = metricHit && normalizeUnit(metricHit.unit) === 'kg'
      ? metricHit.value
      : extractWeight(effectiveRaw);
    const areaHit = matchArea(effectiveRaw, areas);
    const matchedArea = areaHit.areaId ? areaById.get(areaHit.areaId) : null;

    // Resolve generic metric value & unit cleanly
    let metricValue = metricHit ? metricHit.value : null;
    let metricUnit = metricHit ? metricHit.unit : null;
    if (metricValue == null && min != null && matchedArea?.metric?.enabled && normalizeUnit(matchedArea.metric.unit) === 'min') {
      metricValue = min;
      metricUnit = matchedArea.metric.unit || 'min';
    } else if (metricValue != null && matchedArea?.metric?.enabled && normalizeUnit(matchedArea.metric.unit) === normalizeUnit(metricUnit)) {
      metricUnit = matchedArea.metric.unit;
    }

    const hasCorrCue = Boolean(inline?.isCorrection) || CORRECTION_ANY_RE.test(raw);
    const isNeg = !inline && NEGATION_RE.test(raw);
    const isDelVerb = DELETE_INTENT_RE.test(raw);
    const isRepLead = REPLACEMENT_LEAD_RE.test(withoutTemporal.replace(CORRECTION_START_RE, '').trim());
    const hasContent = hasMeaningfulContent(effectiveRaw);
    const isPureFiller = !areaHit.areaId && min == null && kg == null && metricValue == null && !hasContent;

    return {
      raw,
      effectiveRaw,
      date: clauseDate,
      dateExplicit: temp.explicit,
      dateLabel: temp.label,
      min,
      kg,
      metricValue,
      metricUnit,
      negatedMin: inline?.negatedMin ?? null,
      areaId: areaHit.areaId,
      hasCorrCue,
      isNeg,
      isDelVerb,
      isRepLead,
      hasContent,
      isPureFiller
    };
  });

  let pendingCorr = null;

  for (let idx = 0; idx < analyzed.length; idx++) {
    const seg = analyzed[idx];
    const next = analyzed[idx + 1] || null;

    // 1. Pure filler ("oh sorry", "wait", "no", "actually")
    if (seg.isPureFiller) {
      if (seg.hasCorrCue || seg.isNeg) {
        pendingCorr = {
          active: true,
          negatedMin: pendingCorr?.negatedMin ?? null,
          negatedAreaId: pendingCorr?.negatedAreaId ?? null
        };
      }
      continue;
    }

    // 2. Negated clause ("I didn't do one hour", "I didn't do fitness today", "remove fitness")
    if (seg.isNeg || seg.isDelVerb) {
      const nextIsReplacement = next && !next.isNeg && !next.isDelVerb && (
        next.isRepLead ||
        next.hasCorrCue ||
        (!next.areaId && (next.min != null || next.kg != null || next.metricValue != null)) ||
        (seg.areaId && next.areaId === seg.areaId) ||
        (!next.hasContent && (next.min != null || next.metricValue != null))
      );

      if (nextIsReplacement && !seg.isDelVerb) {
        pendingCorr = {
          active: true,
          negatedMin: seg.min ?? pendingCorr?.negatedMin ?? null,
          negatedAreaId: seg.areaId ?? pendingCorr?.negatedAreaId ?? null
        };
        continue;
      }

      // Standalone retraction/deletion!
      const draftIdx = findMatchingDraft(
        operations.filter(op => op.action === 'add'),
        { areaId: seg.areaId, negatedAreaId: pendingCorr?.negatedAreaId, negatedMin: seg.min }
      );
      const addOps = operations.filter(op => op.action === 'add');
      if (draftIdx >= 0 && (seg.areaId || seg.min != null || seg.metricValue != null || pendingCorr?.active)) {
        const targetDraft = addOps[draftIdx];
        const realIdx = operations.indexOf(targetDraft);
        if (realIdx >= 0) operations.splice(realIdx, 1);
      } else {
        const existing = findMatchingExisting(existingTodayEntries, {
          areaId: seg.areaId,
          negatedAreaId: pendingCorr?.negatedAreaId,
          negatedMin: seg.min,
          text: seg.effectiveRaw
        });
        if (existing) {
          operations.push({
            action: 'delete',
            targetId: existing.id,
            areaId: existing.areaId,
            date: existing.date || seg.date,
            text: existing.text,
            min: existing.min ?? null,
            kg: existing.kg ?? null,
            metricValue: existing.metricValue ?? existing.kg ?? null,
            metricUnit: existing.metricUnit ?? (existing.kg != null ? 'kg' : null),
            suggestedAreaName: null,
            note: `Removed "${existing.text}"`
          });
        }
      }
      pendingCorr = null;
      continue;
    }

    // 3. Correction or replacement clause ("it was two hours", "actually fitness was 2 hours", "change fitness from 1h to 2h")
    const isCorrectionFlow = Boolean(pendingCorr?.active) || seg.hasCorrCue || seg.isRepLead;
    const isDurationOnlyFollowup = !seg.areaId && !seg.hasContent && (seg.min != null || seg.kg != null || seg.metricValue != null);

    if (isCorrectionFlow || isDurationOnlyFollowup) {
      const addOps = operations.filter(op => op.action === 'add');
      const corrCtx = {
        areaId: seg.areaId,
        negatedAreaId: pendingCorr?.negatedAreaId ?? null,
        negatedMin: seg.negatedMin ?? pendingCorr?.negatedMin ?? null,
        text: seg.effectiveRaw
      };

      // First try updating a draft from earlier in THIS same transcript
      const draftIdx = findMatchingDraft(addOps, corrCtx);
      const canUpdateDraft = draftIdx >= 0 && (
        !seg.areaId ||
        addOps[draftIdx].areaId === seg.areaId ||
        seg.isRepLead ||
        Boolean(pendingCorr?.active)
      );

      if (canUpdateDraft) {
        const target = addOps[draftIdx];
        if (seg.min != null) target.min = seg.min;
        if (seg.kg != null) target.kg = seg.kg;
        if (seg.metricValue != null) {
          target.metricValue = seg.metricValue;
          target.metricUnit = seg.metricUnit;
        } else if (seg.min != null && target.metricUnit && normalizeUnit(target.metricUnit) === 'min') {
          target.metricValue = seg.min;
        }
        if (seg.areaId && seg.areaId !== target.areaId) {
          target.areaId = seg.areaId;
          target.suggestedAreaName = null;
        }
        if (seg.hasContent && !seg.isRepLead) {
          target.text = buildDisplayText(seg.effectiveRaw, areaById.get(target.areaId), target.min, target.text);
        } else {
          target.text = buildDisplayText(target.text, areaById.get(target.areaId), target.min, target.text);
        }
        pendingCorr = null;
        continue;
      }

      // Otherwise check already-logged entries (follow-up self-correction!)
      const existing = findMatchingExisting(existingTodayEntries, corrCtx);
      const shouldUpdateExisting = existing && (
        Boolean(pendingCorr?.active) ||
        seg.hasCorrCue ||
        seg.isRepLead ||
        isDurationOnlyFollowup
      );

      if (shouldUpdateExisting) {
        const newAreaId = seg.areaId || existing.areaId;
        const newMin = seg.min != null ? seg.min : (existing.min ?? null);
        const newKg = seg.kg != null ? seg.kg : (existing.kg ?? null);
        const areaObj = areaById.get(newAreaId);
        let newMetricValue = seg.metricValue != null ? seg.metricValue : (existing.metricValue ?? existing.kg ?? null);
        let newMetricUnit = seg.metricUnit != null ? seg.metricUnit : (existing.metricUnit ?? (existing.kg != null ? 'kg' : null));
        if (seg.min != null && areaObj?.metric?.enabled && normalizeUnit(areaObj.metric.unit) === 'min') {
          newMetricValue = seg.min;
          newMetricUnit = areaObj.metric.unit;
        }
        const newText = (seg.hasContent && !seg.isRepLead && !seg.isPureFiller)
          ? buildDisplayText(seg.effectiveRaw, areaObj, newMin, existing.text)
          : existing.text;

        const prevUpdate = operations.find(op => op.action === 'update' && op.targetId === existing.id);
        if (prevUpdate) {
          prevUpdate.areaId = newAreaId;
          prevUpdate.min = newMin;
          prevUpdate.kg = newKg;
          prevUpdate.metricValue = newMetricValue;
          prevUpdate.metricUnit = newMetricUnit;
          prevUpdate.text = newText;
        } else {
          operations.push({
            action: 'update',
            targetId: existing.id,
            areaId: newAreaId,
            date: existing.date || seg.date,
            text: newText,
            min: newMin,
            kg: newKg,
            metricValue: newMetricValue,
            metricUnit: newMetricUnit,
            suggestedAreaName: null,
            note: buildUpdateNote(existing, {
              min: newMin,
              kg: newKg,
              metricValue: newMetricValue,
              metricUnit: newMetricUnit,
              areaId: newAreaId
            }, areaById)
          });
        }
        pendingCorr = null;
        continue;
      }

      pendingCorr = null;
    }

    // 4. Normal new activity item
    const areaId = seg.areaId || INBOX_ID;
    const areaObj = areaById.get(areaId);
    const displayText = buildDisplayText(seg.effectiveRaw, areaObj, seg.min, null);
    if (!displayText && seg.min == null && seg.kg == null && seg.metricValue == null) continue;

    operations.push({
      action: 'add',
      targetId: null,
      areaId,
      date: seg.date,
      text: displayText,
      min: seg.min,
      kg: seg.kg,
      metricValue: seg.metricValue,
      metricUnit: seg.metricUnit,
      suggestedAreaName: areaId === INBOX_ID ? suggestAreaName(seg.effectiveRaw) : null,
      note: areaId === INBOX_ID ? 'Placed in Other / Inbox' : null
    });
  }

  return operations;
}

function formatMinShort(m) {
  if (!m) return 'no time';
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`;
}

function buildUpdateNote(existing, next, areaById) {
  const parts = [];
  if (existing.min !== next.min && next.min != null) {
    parts.push(`${formatMinShort(existing.min)} → ${formatMinShort(next.min)}`);
  }
  if (next.metricValue != null && next.metricUnit && normalizeUnit(next.metricUnit) !== 'min' && existing.metricValue !== next.metricValue) {
    const prevVal = existing.metricValue ?? existing.kg;
    parts.push(`${prevVal != null ? `${prevVal} ${next.metricUnit} → ` : ''}${next.metricValue} ${next.metricUnit}`);
  } else if (existing.kg !== next.kg && next.kg != null) {
    parts.push(`${existing.kg ? existing.kg + ' kg → ' : ''}${next.kg} kg`);
  }
  if (existing.areaId !== next.areaId) {
    const targetName = areaById.get(next.areaId)?.name || 'Other / Inbox';
    parts.push(`moved to ${targetName}`);
  }
  return parts.length ? `Updated (${parts.join(', ')})` : 'Updated existing entry';
}

function formatAreaPromptLine(a) {
  let metricDesc = '';
  if (a.metric?.enabled && a.metric.unit) {
    const modeTxt = a.metric.mode === 'latest' ? 'latest value' : 'daily total';
    const targetTxt = a.metric.target ? `, target ${a.metric.target} ${a.metric.unit}` : '';
    metricDesc = ` (tracks numeric "${a.metric.unit}", ${modeTxt}${targetTxt})`;
  } else if (a.tracksWeight) {
    metricDesc = ' (tracks numeric "kg", latest value)';
  }
  return `- id: "${a.id}", name: "${a.name}"${a.description ? `, hints: "${a.description}"` : ''}${metricDesc}`;
}

/**
 * Builds the structured tracker prompt with custom focus areas, generic metrics, and temporal date context.
 */
export function buildAiPrompt(transcript, areas = [], existingTodayEntries = [], options = {}) {
  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const activeKey = options.activeDate || todayKey;

  const areasList = areas.length
    ? areas.map(formatAreaPromptLine).join('\n')
    : '(The user has not created any focus areas yet. Put all activities in "__inbox__" with a helpful suggestedAreaName.)';

  const existingList = existingTodayEntries.length
    ? existingTodayEntries.map(e => {
        const areaName = areas.find(a => a.id === e.areaId)?.name || 'Other / Inbox';
        const mVal = e.metricValue ?? e.kg ?? null;
        const mUnit = e.metricUnit ?? (e.kg != null ? 'kg' : null);
        return `- id: "${e.id}", date: "${e.date || activeKey}", areaId: "${e.areaId}" (${areaName}), text: "${e.text}", min: ${e.min ?? 'null'}, metricValue: ${mVal ?? 'null'}, metricUnit: ${mUnit ? `"${mUnit}"` : 'null'}`;
      }).join('\n')
    : '(None logged yet for this day.)';

  return `You are a friendly, accurate personal daily tracker assistant.
Analyze the user's spoken/typed note and convert it into structured tracker operations.

TODAY'S DATE: ${todayKey}
CURRENTLY VIEWED DATE: ${activeKey}

USER'S CUSTOM FOCUS AREAS:
${areasList}

ENTRIES ALREADY LOGGED:
${existingList}

RULES:
1. Return ONLY a valid JSON array (no markdown fences, no commentary) of operation objects with these exact keys:
   - "action": "add" | "update" | "delete"
   - "targetId": string id from ENTRIES ALREADY LOGGED (required for "update" and "delete"; null for "add")
   - "areaId": one of the focus area ids above, OR "${INBOX_ID}" if the activity does not clearly fit any of the user's created focus areas
   - "date": "YYYY-MM-DD" calendar date (default "${activeKey}"; if the user says "yesterday", "last night", "2 days ago", or a past weekday, compute the exact YYYY-MM-DD relative to TODAY'S DATE ${todayKey})
   - "suggestedAreaName": short 1-3 word suggested focus area name (in the user's language) ONLY when areaId is "${INBOX_ID}", otherwise null
   - "text": clean, concise summary of the activity in the same language as the note (do NOT include filler like "oh sorry", temporal words like "yesterday", or retracted durations)
   - "min": total duration in minutes as an integer (e.g., "two hours" -> 120, "an hour and a half" -> 90), or null if no duration mentioned
   - "metricValue": numeric value extracted from speech (e.g., 68.4 for "68.4 kg", 20 for "20 pages", 5.2 for "5.2 km", 6 for "6 glasses", 45 for "45 minutes" when area tracks min), or null
   - "metricUnit": unit string (e.g. "kg", "min", "km", "g", "pages", "glasses", or custom area unit) when metricValue is present, else null
   - "kg": body weight in kg as a number if unit is kg, otherwise null
   - "note": short human-readable note for updates/deletes (e.g., "Updated from 1h to 2h"), or null
2. Mid-sentence self-correction: If the user corrects themselves inside this note (e.g. "I did fitness for 1 hour... oh sorry, I didn't do 1 hour, it was 2 hours"), emit ONLY the single corrected version and NEVER double-count or keep the retracted number.
3. Follow-up self-correction: If the user is correcting, changing, or retracting an entry already in ENTRIES ALREADY LOGGED, use "action": "update" (or "delete") with its exact "targetId" so the existing entry is overwritten instead of duplicated.
4. Never invent focus area ids that are not listed above. If an activity doesn't fit any listed focus area, use "${INBOX_ID}".

USER NOTE:
${transcript}`;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Safely parses and validates the JSON array returned by an AI model.
 */
export function parseAiOperations(rawText, areas = [], existingTodayEntries = [], options = {}) {
  const cleaned = String(rawText || '')
    .replace(/```json|```/gi, '')
    .trim();

  let jsonStr = cleaned;
  const startIdx = cleaned.indexOf('[');
  const endIdx = cleaned.lastIndexOf(']');
  if (startIdx >= 0 && endIdx > startIdx) {
    jsonStr = cleaned.slice(startIdx, endIdx + 1);
  }

  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed)) throw new Error('Expected JSON array');

  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const defaultDate = options.activeDate || todayKey;
  const areaById = new Map(areas.map(a => [a.id, a]));
  const validAreaIds = new Set(areas.map(a => a.id));
  const existingById = new Map(existingTodayEntries.map(e => [String(e.id), e]));
  const result = [];

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const action = ['add', 'update', 'delete'].includes(item.action) ? item.action : 'add';
    const rawTargetId = item.targetId != null ? String(item.targetId) : null;
    const existing = rawTargetId ? existingById.get(rawTargetId) : null;

    if ((action === 'update' || action === 'delete') && !existing) {
      if (action === 'delete') continue;
    }

    const effectiveAction = (action === 'update' && !existing) ? 'add' : action;
    let areaId = typeof item.areaId === 'string' && validAreaIds.has(item.areaId)
      ? item.areaId
      : INBOX_ID;

    if (effectiveAction === 'update' && existing && !validAreaIds.has(item.areaId) && item.areaId !== INBOX_ID) {
      areaId = existing.areaId;
    }

    const text = String(item.text || existing?.text || '').trim();
    if (!text && effectiveAction !== 'delete') continue;

    const minNum = item.min != null && item.min !== '' ? Math.round(Number(item.min)) : null;
    const validMin = Number.isFinite(minNum) && minNum > 0 ? minNum : null;

    const rawMetricVal = item.metricValue != null && item.metricValue !== ''
      ? Number(item.metricValue)
      : (item.kg != null && item.kg !== '' ? Number(item.kg) : null);
    let metricValue = Number.isFinite(rawMetricVal) && rawMetricVal > 0 ? Math.round(rawMetricVal * 100) / 100 : null;
    let metricUnit = item.metricUnit ? String(item.metricUnit).trim().slice(0, 18) : (item.kg != null && item.kg !== '' ? 'kg' : null);

    const areaObj = areaById.get(areaId);
    if (metricValue == null && validMin != null && areaObj?.metric?.enabled && normalizeUnit(areaObj.metric.unit) === 'min') {
      metricValue = validMin;
      metricUnit = areaObj.metric.unit || 'min';
    }
    if (metricValue != null && !metricUnit && areaObj?.metric?.enabled && areaObj.metric.unit) {
      metricUnit = areaObj.metric.unit;
    }

    const kgNum = item.kg != null && item.kg !== ''
      ? Number(item.kg)
      : (metricValue != null && normalizeUnit(metricUnit) === 'kg' ? metricValue : null);
    const validKg = Number.isFinite(kgNum) && kgNum > 0 ? kgNum : null;

    // Validate date (prevent future dates beyond todayKey)
    let opDate = typeof item.date === 'string' && ISO_DATE_RE.test(item.date.trim())
      ? item.date.trim()
      : (existing?.date || defaultDate);
    if (opDate > todayKey) opDate = todayKey;

    result.push({
      action: effectiveAction,
      targetId: existing ? existing.id : null,
      areaId,
      date: opDate,
      suggestedAreaName: areaId === INBOX_ID
        ? String(item.suggestedAreaName || suggestAreaName(text)).slice(0, 32)
        : null,
      text: text || existing?.text || 'Activity',
      min: validMin,
      kg: validKg,
      metricValue,
      metricUnit: metricValue != null ? metricUnit : null,
      note: item.note ? String(item.note).slice(0, 100) : null
    });
  }

  return result;
}

/**
 * Calls Anthropic Messages API directly from the browser (if API key is configured).
 */
export async function parseTranscriptWithAI(transcript, areas, existingTodayEntries, apiKey, fetchImpl = fetch) {
  if (!apiKey) return null;
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return [];

  const prompt = buildAiPrompt(stripped, areas, existingTodayEntries);
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: DEFAULT_AI_MODEL,
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch (_) {}
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const rawText = (data.content || []).map(c => c.text || '').join('');
  return parseAiOperations(rawText, areas, existingTodayEntries);
}

/* ---------------- Lazlu Companion Chat, Compliments & Multilingual Brain ---------------- */

const KAZAKH_CHAR_RE = /[әғқңөұүһі]/iu;
const CYRILLIC_RE = /[\u0400-\u04FF]/u;

/**
 * Lightweight multilingual language detector (en, ru, kk, nl, es, de, fr).
 */
export function detectLanguage(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return 'en';
  if (KAZAKH_CHAR_RE.test(s) || /(?:^|[^\p{L}])(?:салем|рахмет|калайсын|жаксы|керемет)(?![\p{L}])/iu.test(s)) {
    return 'kk';
  }
  if (CYRILLIC_RE.test(s)) return 'ru';
  if (/\b(?:hoi|doei|hoe\s+gaat|dank\s*je|dankjewel|bedankt|lief|schattig|leuk|goedemorgen|goedenavond|fijn)\b/iu.test(s)) {
    return 'nl';
  }
  if (/\b(?:hola|gracias|c[oó]mo\s+est[aá]s|buenos\s+d[ií]as|buenas\s+noches|linda|lindo|bonita|bonito|eres|genial)\b/iu.test(s)) {
    return 'es';
  }
  if (/\b(?:hallo|wie\s+geht|danke|s[uü][sß]|lieb|nett|guten\s+morgen|gute\s+nacht|toll)\b/iu.test(s)) {
    return 'de';
  }
  if (/\b(?:bonjour|salut|merci|[cç]a\s+va|mignon|mignonne|gentil|gentille|bonne\s+nuit|super)\b/iu.test(s)) {
    return 'fr';
  }
  return 'en';
}

const SPEECH_LANG_MAP = {
  en: 'en-US',
  ru: 'ru-RU',
  kk: 'kk-KZ',
  nl: 'nl-NL',
  es: 'es-ES',
  de: 'de-DE',
  fr: 'fr-FR'
};

export function speechLangFor(lang) {
  return SPEECH_LANG_MAP[lang] || 'en-US';
}

const DIRECT_AFFECTION_RE =
  /(?:^|[^\p{L}])(?:cute|cutie|cutie\s+pie|sweetie\s+pie|my\s+pie|sweetie|honey|sweetheart|cupcake|muffin|pumpkin|sunshine|bestie|pookie|baby|babe|adorable|sweet|sweetest|kind|kindest|angel|precious|darling|good\s+(?:job|ghost|buddy|spirit|lazlu|lumi|girl|boy)|love\s+(?:you|u|lazlu|my\s+lazlu|lumi|my\s+lumi)|i\s+like\s+(?:you|lazlu|lumi)|my\s+(?:lazlu|lazloo|lumi|loomi|lumie|little\s+ghost|ghost|buddy|love)|милая|милый|добрая|добрый|умница|молодец|люблю\s+тебя|обожаю|ты\s+лучшая|ты\s+лучший|красавица|лапочка|солнышко|зайка|котик|lief|schattig|schatje|je\s+bent\s+de\s+beste|linda|lindo|cari[ñn]o|te\s+quiero|eres\s+genial|s[uü][sß]|schatz|ich\s+mag\s+dich|mignon|mignonne|gentil|gentille|mon\s+chou|je\s+t'aime|сүйкімді|жаным|жақсысың)(?![\p{L}])/iu;

const PRAISE_ADJ_RE =
  /(?:^|[^\p{L}])(?:pretty|lovely|beautiful|smart|clever|genius|amazing|awesome|wonderful|best|great|helpful|cool|fine|nice|хорошая|хороший|классная|классный|крутая|супер|geweldig|knap|bonita|bonito|incre[ií]ble|wunderbar|lieb|nett|керемет|әдемі)(?![\p{L}])/iu;

const ADDRESS_LUMI_RE =
  /(?:^|[^\p{L}])(?:you|you're|u|lazlu|lazloo|лазлу|lumi|loomi|lumie|lummy|луми|ты|тебя|тебе|jij|je|t[uú]|eres|du|tu|сен)(?![\p{L}])/iu;

const COMPLIMENT_RE = {
  test(s) {
    return DIRECT_AFFECTION_RE.test(s) || (PRAISE_ADJ_RE.test(s) && ADDRESS_LUMI_RE.test(s));
  }
};

const CALL_LUMI_ONLY_RE =
  /^(?:(?:hey|hi|hello|oh|yo|aww+|heyy+|my|little|sweet|привет|эй|ой|моя|мой|hoi|hola|hallo|salut|сәлем)[\s,!?.]*)?(?:lazlu|lazloo|лазлу|lumi|loomi|lumie|lummy|луми)(?:[\s,!?.]+(?:lazlu|lazloo|лазлу|lumi|loomi|lumie|lummy|луми))*[\s,!?.]*$/iu;

const PLAYFUL_JOY_RE =
  /(?:^|[^\p{L}])(?:haha+|hehe+|hihi+|lol|lmao|funny|hilarious|yay+|woohoo|hurray|awesome\s+news|great\s+news|so\s+happy|super\s+happy|excited|let'?s\s+play|play\s+with\s+me|do\s+a\s+(?:spin|twirl|trick|flip|dance)|spin\s+around|turn\s+around|twirl|dance|fly\s+around|boo!?|хаха+|хихи+|ура+|весело|смешно|покружись|потанцуй|поиграем|я\s+счастлив|радостно|blij|grappig|dansen|jaja+|feliz|bailar|lustig|tanzen|joyeux|danser|қуаныштымын)(?![\p{L}])/iu;

const COMFORT_FEELING_RE =
  /(?:^|[^\p{L}])(?:i'?m\s+(?:so\s+|really\s+|a\s+bit\s+)?(?:tired|exhausted|sad|stressed|anxious|lonely|overwhelmed|down|bored|sleepy|sick|upset|worried|burned\s+out|burnt\s+out)|feeling\s+(?:tired|sad|down|stressed|anxious|lonely|low|bad|rough|sick)|rough\s+day|hard\s+day|bad\s+day|long\s+day|tough\s+day|need\s+a\s+hug|hug\s+me|miss\s+you|устал[аи]?|грустно|тоскливо|тяж[её]лый\s+день|плохой\s+день|стресс|тревожно|одиноко|нет\s+сил|обними|moe|verdrietig|gestrest|zware\s+dag|cansad[oa]|triste|estresad[oa]|m[uü]de|traurig|gestresst|fatigu[eé]e?|triste|шаршадым|мұңайып)(?![\p{L}])/iu;

const HOW_ARE_YOU_RE =
  /(?:how\s+are\s+you|how['’]s\s+it\s+going|how\s+do\s+you\s+feel|are\s+you\s+(?:ok|okay|good|fine|happy)|what['’]s\s+up|как\s+дела|как\s+ты|как\s+настроение|ты\s+в\s+порядке|hoe\s+gaat\s+het|alles\s+goed|c[oó]mo\s+est[aá]s|qu[eé]\s+tal|wie\s+geht(?:'s|\s+es)|[cç]a\s+va|comment\s+vas|қалайсың|қалың\s+қалай)/iu;

const IDENTITY_HELP_RE =
  /(?:who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|help\s+me|tell\s+me\s+about\s+yourself|are\s+you\s+(?:a\s+ghost|casper|ai|real)|кто\s+ты|что\s+ты\s+умеешь|помоги\s+мне|wie\s+ben\s+jij|wat\s+kun\s+je|qui[eé]n\s+eres|wer\s+bist\s+du|qui\s+es[\s-]tu|сен\s+кімсің)/iu;

const CHEER_ME_UP_RE =
  /(?:cheer\s+me\s+up|tell\s+me\s+something\s+(?:nice|sweet|good|kind)|motivate\s+me|encourage\s+me|say\s+something\s+nice|поддержи\s+меня|скажи\s+что[\s-]нибудь\s+(?:хорошее|приятное|милое)|мотивируй)/iu;

const THANKS_RE =
  /(?:^|[^\p{L}])(?:thank\s+you|thanks|thx|ty|appreciate\s+it|спасибо|благодарю|рахмет|bedankt|dankjewel|dank\s+je|gracias|danke|merci)(?![\p{L}])/iu;

const GREETING_RE =
  /^(?:hi|hey|hello|heya|good\s+morning|good\s+afternoon|good\s+evening|good\s+night|morning|bye|goodbye|see\s+you|привет|здравствуй|доброе\s+утро|добрый\s+день|добрый\s+вечер|спокойной\s+ночи|пока|сәлем|қайырлы\s+таң|қайырлы\s+түн|hoi|goedemorgen|goedenavond|doei|hola|buenos\s+d[ií]as|buenas\s+noches|hallo|guten\s+morgen|gute\s+nacht|bonjour|salut|bonne\s+nuit)\b/iu;

const SUMMARY_QUERY_RE =
  /(?:what\s+did\s+i\s+do|how(?:'s|\s+is)\s+my\s+day|my\s+(?:progress|summary|stats|day\s+so\s+far)|show\s+my\s+day|что\s+я\s+(?:сегодня\s+)?сделал|мой\s+прогресс|как\s+мой\s+день|wat\s+heb\s+ik\s+gedaan|qu[eé]\s+hice\s+hoy|was\s+habe\s+ich\s+gemacht)/iu;

// Explicit activity/task action cues (e.g. "I did ...", "we did ...", "they did ...", "went ...", "studied ...", "log ...")
const TASK_ACTION_RE =
  /(?:^|[^\p{L}])(?:(?:i|we|they|he|she)\s+(?:just\s+|also\s+)?(?:did|do|went|finished|completed|practised|practiced|worked|studied|learned|learnt|read|wrote|ran|walked|jogged|swam|cooked|cleaned|played|spent|attended|made|drew|painted|meditated|lifted|stretched|trained|exercised|weighed|applied|sent|built|coded|fixed|organized|tidied)|went\s+(?:to|for)\s+(?:the\s+)?(?:gym|a\s+run|a\s+walk|a\s+jog|a\s+swim|yoga|class|work)|(?:log|add|record|track|save|change|update|remove|delete)\s+(?:my\s+|that\s+)?[\p{L}]+|я\s+(?:сделал[аи]?|позанимал[асьи]+|занимал[асьи]+|работал[аи]?|учил[асьи]+|бегал[аи]?|ходил[аи]?|читал[аи]?|писал[аи]?|готовил[аи]?|убирал[асьи]+|тренировал[асьи]+)|занимал[асьи]+|мы\s+сделали|они\s+сделали|мен\s+(?:жасадым|оқыдым|жұмыс\s+істедім)|ik\s+heb\s+.+?\s+(?:gedaan|gesport|gewerkt|gestudeerd|gelopen|gelezen)|hice\s+|trabaj[eé]\s+|estudi[eé]\s+|ich\s+habe\s+.+?\s+(?:gemacht|gearbeitet|gelernt|trainiert)|j'ai\s+(?:fait|travaill[eé]|[eé]tudi[eé]|couru))(?![\p{L}])/iu;

const FEELING_EXCLUSION_RE =
  /^(?:i|we|they)\s+(?:did|had)\s+(?:a\s+)?(?:good|great|bad|rough|hard|long|tough|nice|okay|ok|wonderful|terrible)\s+(?:day|time|morning|evening|night)\b/iu;

const REPLIES = {
  blush_compliment: {
    en: [
      "Aww, you're making me glow! Tell me about your day.",
      "Hehe, stop it — you're making Lazlu turn bright pink! You're the sweetest!",
      "Aww, my heart is sparkling! Lazlu is blushing so much right now!"
    ],
    ru: [
      'Ой, не смущай меня — Лазлу вся покраснела и закружилась! Спасибо, друг!',
      'Хи-хи, я прямо розовею от радости! Ты такой добрый!',
      'Ах, спасибо! Лазлу сейчас светится, кружится и вся краснеет!'
    ],
    kk: [
      'Ой, ұялтып жібердің ғой — Лазлу қызарып кетті! Рахмет, досым!',
      'Хи-хи, көп рахмет! Лазлу өте қуанышты!'
    ],
    nl: [
      'Aww, wat lief! Lazlu wordt helemaal roze en draait een rondje van blijdschap!',
      'Hihi, dankjewel! Nu bloost Lazlu helemaal!'
    ],
    es: [
      '¡Ay, qué lindo! ¡Haces que Lazlu se ponga toda rosita y dé vueltas de alegría! ¡Gracias!',
      '¡Jiji, me estoy sonrojando! ¡Eres muy amable!'
    ],
    de: [
      'Aww, hör auf — Lazlu wird ganz rosa und dreht sich vor Freude! Danke, mein Freund!',
      'Hihi, jetzt werde ich ganz rot! Wie lieb von dir!'
    ],
    fr: [
      'Aww, arrête — tu fais rougir Lazlu tout en rose ! Merci !',
      'Hihi, je rougis et je tournoie de joie ! Tu es tellement gentil !'
    ]
  },
  call_lumi: {
    en: [
      "Hehe, yes? Lazlu is right here and blushing! What's on your mind?",
      "Ooh, you called me! Lazlu is floating right beside you — tell me anything!",
      "Lazlu, Lazlu! Hehe, I'm here and glowing! How can I help you today?"
    ],
    ru: [
      'Хи-хи, да-да! Лазлу прямо здесь! Что расскажешь?',
      'Ой, ты меня позвал! Лазлу рядом — слушаю тебя!'
    ],
    kk: ['Хи-хи, иә! Лазлу осында! Не жаңалық бар?'],
    nl: ['Hihi, ja? Lazlu is hier! Vertel maar!'],
    es: ['¡Jiji, sí! ¡Lazlu está aquí mismito! ¿Qué me cuentas?'],
    de: ['Hihi, ja? Lazlu ist genau hier! Was gibt es Neues?'],
    fr: ['Hihi, oui ? Lazlu est juste là ! Quoi de neuf ?']
  },
  playful_joy: {
    en: [
      "Wheee! Look at Lazlu twirl! I love seeing you in such a bright mood!",
      "Hehe, yay! Lazlu is doing a happy little loop-de-loop for you!",
      "Woohoo! That makes Lazlu glow like a little star! Tell me more!"
    ],
    ru: [
      'Уиии! Смотри, как Лазлу кружится! Обожаю, когда у тебя такое классное настроение!',
      'Хи-хи, ура! Лазлу прямо сияет и танцует в воздухе для тебя!'
    ],
    kk: ['Уиии! Лазлу қуанып айналып билеп жатыр! Көңіл-күйің керемет екен!'],
    nl: ['Joepie! Kijk Lazlu eens ronddraaien! Wat fijn om je zo vrolijk te horen!'],
    es: ['¡Yupi! ¡Mira cómo gira Lazlu! ¡Me encanta verte tan feliz!'],
    de: ['Juhu! Schau mal, wie Lazlu sich dreht! Wie schön, dass du so gut drauf bist!'],
    fr: ['Youpi ! Regarde Lazlu tournoyer ! J’adore te voir si joyeux !']
  },
  comfort_empathy: {
    en: [
      "Aww, come here friend… it's totally okay to rest. Lazlu is floating right beside you, take a gentle breath.",
      "I hear you, friend. Tough days happen — be soft with yourself tonight. Lazlu is always here for you.",
      "Sending you the warmest little ghost hug. You don't have to do everything today — just breathe."
    ],
    ru: [
      'Ой, иди сюда, друг… Отдыхать — это совершенно нормально. Лазлу рядом, сделай спокойный вдох.',
      'Я тебя слышу, друг. Бывают непростые дни — побереги себя сегодня. Лазлу всегда рядом.',
      'Посылаю тебе самые тёплые объятия. Тебе не нужно успевать всё сегодня — просто передохни.'
    ],
    kk: ['Жаным-ау, демалу өте маңызды. Лазлу әрқашан сенің жаныңда — терең тыныс ал.'],
    nl: ['Aww, kom maar even op adem. Het is helemaal oké om rust te nemen — Lazlu is bij je.'],
    es: ['Ay, amigo… está totalmente bien descansar. Lazlu está aquí contigo, respira despacito.'],
    de: ['Aww, komm mal her… es ist völlig okay auszuruhen. Lazlu ist genau bei dir.'],
    fr: ['Aww, viens là… c’est tout à fait normal de te reposer. Lazlu est juste à côté de toi.']
  },
  how_are_you: {
    en: [
      "Lazlu is doing wonderfully — feeling light, floaty, and happy! How are you doing today?",
      "I'm glowing and feeling great! Lazlu is always kind and ready for you. How's your day?",
      "Lazlu is fine and floating happily! Tell me how your day is going, friend."
    ],
    ru: [
      'У Лазлу всё замечательно — парю от радости и вся свечусь! А как у тебя дела?',
      'Лазлу в прекрасном настроении! Как проходит твой день, друг?'
    ],
    kk: ['Лазлуда бәрі керемет, қуанып ұшып жүрмін! Өзің қалайсың, досым?'],
    nl: ['Met Lazlu gaat het super — lekker licht en vrolijk! Hoe gaat het met jou vandaag?'],
    es: ['¡Lazlu está súper bien, flotando de alegría! ¿Y tú cómo estás hoy?'],
    de: ['Lazlu geht es wunderbar — ganz leicht und fröhlich! Wie geht es dir heute?'],
    fr: ['Lazlu va à merveille — toute légère et joyeuse ! Et toi, comment vas-tu ?']
  },
  identity_help: {
    en: [
      "I'm Lazlu, your friendly floating companion! Chat with me anytime in any language, or say things like 'I did fitness for 1 hour' and I'll tuck them neatly into your sections!"
    ],
    ru: [
      'Я Лазлу — твой добрый летающий помощник! Со мной можно просто болтать на любом языке, а если скажешь «я занимался фитнесом 1 час», я аккуратно запишу это в нужный раздел!'
    ],
    kk: ['Мен Лазлумын — сенің мейірімді көмекшің! Кез келген тілде сөйлесе аласың, ал «мен 1 сағат жаттығу жасадым» десең, бөлімге сақтап қоямын!'],
    nl: ['Ik ben Lazlu, jouw vriendelijke zwevende maatje! Klets lekker met me, of zeg bijvoorbeeld "ik heb 1 uur gesport" en ik zet het netjes in je secties!'],
    es: ['¡Soy Lazlu, tu amigable compañero flotante! Habla conmigo cuando quieras, o dime "hice ejercicio 1 hora" y lo guardaré ordenadito.'],
    de: ['Ich bin Lazlu, dein freundlicher kleiner Geist! Plaudere einfach mit mir oder sag "ich habe 1 Stunde trainiert" und ich sortiere es für dich ein.'],
    fr: ['Je suis Lazlu, ton petit compagnon flottant ! Discute avec moi quand tu veux, ou dis « j’ai fait 1 heure de sport » et je le rangerai pour toi.']
  },
  cheer_up: {
    en: [
      "You are doing so much better than you think, friend! Even tiny steps count, and Lazlu is cheering for you!",
      "Remember how far you've already come! Lazlu thinks you're wonderful — one cozy step at a time."
    ],
    ru: [
      'У тебя всё получается гораздо лучше, чем тебе кажется! Даже маленькие шаги важны, и Лазлу болеет за тебя!'
    ],
    kk: ['Сен өзің ойлағаннан әлдеқайда жақсы келе жатырсың! Лазлу саған сенеді!'],
    nl: ['Je doet het veel beter dan je denkt! Zelfs kleine stapjes tellen, en Lazlu moedigt je aan!'],
    es: ['¡Lo estás haciendo mucho mejor de lo que crees! Cada pasito cuenta y Lazlu te anima mucho.'],
    de: ['Du machst das viel besser, als du denkst! Jeder kleine Schritt zählt und Lazlu feuert dich an!'],
    fr: ['Tu t’en sors bien mieux que tu ne le penses ! Chaque petit pas compte et Lazlu t’encourage !']
  },
  thanks: {
    en: [
      "Aww, you're so welcome! Lazlu loves helping you.",
      "Anytime, friend! You're making Lazlu smile so big!"
    ],
    ru: [
      'Пожалуйста! Лазлу всегда рада помочь тебе!',
      'Не за что, друг! Ты заставляешь Лазлу улыбаться!'
    ],
    kk: ['Оқасы жоқ, досым! Лазлу саған көмектескенді жақсы көреді!'],
    nl: ['Graag gedaan! Lazlu helpt je supergraag!'],
    es: ['¡De nada, amigo! ¡A Lazlu le encanta ayudarte!'],
    de: ['Sehr gerne! Lazlu hilft dir immer mit Freude!'],
    fr: ['Avec plaisir ! Lazlu adore t’aider !']
  },
  greeting: {
    en: [
      "Hey there! Lazlu is so happy to see you — how's your day going?",
      "Hi friend! Lazlu is glowing and ready whenever you want to chat or log your day."
    ],
    ru: [
      'Привет, друг! Лазлу так рада тебя видеть! Как твой день?',
      'Приветик! Лазлу тут и готова поболтать или записать твои дела.'
    ],
    kk: ['Сәлем, досым! Лазлу сені көргеніне өте қуанышты! Күнің қалай өтіп жатыр?'],
    nl: ['Hoi! Lazlu is zo blij je te zien — hoe is je dag?'],
    es: ['¡Hola! ¡Lazlu está feliz de verte! ¿Cómo va tu día?'],
    de: ['Hallo! Lazlu freut sich so, dich zu sehen — wie läuft dein Tag?'],
    fr: ['Coucou ! Lazlu est ravie de te voir — comment se passe ta journée ?']
  },
  goodnight: {
    en: ["Sweet dreams, friend! Lazlu will keep your day tucked safe and sound."],
    ru: ['Спокойной ночи, друг! Лазлу бережно сохранит всё за сегодня.'],
    kk: ['Қайырлы түн, досым! Тәтті түс көр!'],
    nl: ['Welterusten! Lazlu bewaart alles veilig voor morgen.'],
    es: ['¡Dulces sueños! Lazlu cuidará todo tu día.'],
    de: ['Gute Nacht! Lazlu passt gut auf deinen Tag auf.'],
    fr: ['Bonne nuit ! Lazlu garde ta journée bien au chaud.']
  },
  casual_chat: {
    en: [
      "Aww, I love chatting with you! Tell me more — or say 'I did ...' anytime you want me to log something.",
      "Lazlu is right here listening! That sounds interesting — what else is on your mind?",
      "Hehe, I hear you, friend! If you ever want me to save a task, just say 'I did ...' and I'll tuck it right in."
    ],
    ru: [
      'Мне так нравится с тобой болтать! Расскажи ещё — или скажи «я сделал...», если хочешь что-то записать.',
      'Лазлу внимательно слушает! Интересно — о чём ещё думаешь?'
    ],
    kk: ['Сенімен сөйлескен өте қызық! Тағы не бар? Бірдеңе жазғың келсе «мен ... жасадым» десең жеткілікті.'],
    nl: ['Ik vind het zo gezellig om met je te kletsen! Wil je iets loggen, zeg dan gewoon "ik heb ... gedaan".'],
    es: ['¡Me encanta charlar contigo! Cuéntame más, o dime "hice..." cuando quieras guardar una actividad.'],
    de: ['Ich plaudere so gern mit dir! Erzähl ruhig mehr — oder sag „ich habe ... gemacht“, wenn ich etwas eintragen soll.'],
    fr: ['J’adore discuter avec toi ! Raconte-moi encore, ou dis « j’ai fait... » quand tu veux noter une activité.']
  }
};

function pickReply(bucket, lang, seed = 0) {
  const byLang = REPLIES[bucket]?.[lang] || REPLIES[bucket]?.en || ['Lazlu is right here!'];
  return byLang[Math.abs(seed) % byLang.length];
}

function buildDailySummaryReply(lang, areas, existingTodayEntries) {
  const areaMap = new Map(areas.map(a => [a.id, a.name]));
  if (!existingTodayEntries.length) {
    if (lang === 'ru') return 'Пока за сегодня ничего не записано — расскажи Лазлу, чем ты занимался!';
    if (lang === 'kk') return 'Бүгінге әлі ештеңе жазылмаған — Лазлуға не істегеніңді айтып бер!';
    if (lang === 'nl') return 'Je hebt vandaag nog niets gelogd — vertel Lazlu maar wat je hebt gedaan!';
    if (lang === 'es') return 'Aún no has registrado nada hoy — ¡cuéntale a Lazlu qué hiciste!';
    if (lang === 'de') return 'Heute ist noch nichts eingetragen — erzähl Lazlu einfach, was du gemacht hast!';
    if (lang === 'fr') return "Tu n'as encore rien noté aujourd'hui — raconte à Lazlu ce que tu as fait !";
    return "You haven't logged anything yet today — tell Lazlu 'I did ...' whenever you want to log something!";
  }

  const totalMin = existingTodayEntries.reduce((s, e) => s + (Number(e.min) || 0), 0);
  const items = existingTodayEntries.slice(0, 4).map(e => {
    const label = areaMap.get(e.areaId) || e.text;
    return e.min ? `${label} (${formatMinShort(e.min)})` : label;
  }).join(', ');

  if (lang === 'ru') {
    return `Сегодня ты уже записал ${existingTodayEntries.length}: ${items}${totalMin ? ` — всего ${formatMinShort(totalMin)}` : ''}. Лазлу гордится тобой!`;
  }
  if (lang === 'nl') {
    return `Vandaag heb je al gelogd: ${items}${totalMin ? ` (${formatMinShort(totalMin)} totaal)` : ''}. Lazlu is trots op je!`;
  }
  return `So far today you logged ${items}${totalMin ? ` — ${formatMinShort(totalMin)} total` : ''}. Lazlu is so proud of you!`;
}

/**
 * Determines whether a spoken/typed message actually contains a task/activity
 * to log, update, or delete — versus pure chat, compliments, emotions, or questions.
 */
/* ---------------- Gentle "Remind me" Speech & Text Parsing ---------------- */

const TOMORROW_CUE_RE = /(?:^|[^\p{L}])(?:tomorrow|tmrw|завтра|ертең|mañana|morgen|demain|domani)(?![\p{L}])/iu;
const PAST_FORGOT_LOG_RE = /(?:^|[^\p{L}])(?:forgot\s+to\s+(?:log|add|record|track)|забыл[аи]?\s+(?:записать|добавить|отметить))(?![\p{L}])/iu;

const REMINDER_POLITE_PREFIX = String.raw`(?:(?:hey\s+lazlu|hi\s+lazlu|lazlu|hey\s+lumi|hi\s+lumi|lumi|oh|wait|please|can\s+you|could\s+you|would\s+you|also|and|then|plus|пожалуйста|слушай|лазлу|луми|и|ещё|еще|а\s+ещё|а\s+еще)[,:\s]+)*`;
const REMINDER_TEMPORAL_PREFIX = String.raw`(?:(?:for\s+|на\s+|para\s+|für\s+|pour\s+|voor\s+|per\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight|завтра|сегодня|вечером|ертең|бүгін|mañana|hoy|morgen|heute|demain|aujourd['’]?hui|vandaag|domani|oggi)[,:\s]+)?`;

const REMINDER_EXPLICIT_CORE = String.raw`(?:` +
  String.raw`(?:(?:set|add|make|create)\s+(?:a\s+)?)?reminders?(?:\s+(?:for\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight))?(?:\s*(?::|—|–|-|\b(?:to|about|that)\b))` +
  String.raw`|remind\s+me(?:\s+(?:for\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight))?(?:\s*(?:[,:]|\b(?:to|about|that)\b))?` +
  String.raw`|don['’]?t(?:\s+let\s+me)?\s+forget(?:\s+(?:for\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight))?(?:\s*(?:[,:]|\b(?:to|about|that)\b))?` +
  String.raw`|do\s+not(?:\s+let\s+me)?\s+forget(?:\s+(?:for\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight))?(?:\s*(?:[,:]|\b(?:to|about|that)\b))?` +
  String.raw`|remember(?:\s+(?:for\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight))?\s+to` +
  String.raw`|need\s+to\s+remember\s+to` +
  String.raw`|(?:(?:leave|make|add)\s+(?:a\s+)?)?note\s+(?:for\s+(?:tomorrow|tmrw|today|later\s+today|tonight)|to\s+self)(?:\s*(?:[,:]|\bto\b))?` +
  String.raw`|напомни(?:\s+мне)?(?:\s+(?:на\s+)?(?:завтра|сегодня|вечером))?(?:\s*(?:[,:]|что(?:бы)?))?` +
  String.raw`|напоминание(?:\s+(?:на\s+)?(?:завтра|сегодня))?\s*[:—–-]?` +
  String.raw`|не\s+(?:дай\s+мне\s+)?заб(?:ыть|удь)(?:\s+(?:завтра|сегодня))?` +
  String.raw`|заметка\s+(?:на\s+(?:завтра|сегодня)|себе)\s*[:—–-]?` +
  String.raw`|(?:маған\s+)?(?:ертең\s+)?еске\s+сал(?:у)?(?:\s*[:—–-])?` +
  String.raw`|ұмытпа(?:йын)?` +
  String.raw`|recu[eé]rdame(?:\s+(?:para\s+)?(?:mañana|hoy))?(?:\s*(?:[,:]|que|de))?` +
  String.raw`|recordatorio(?:\s+(?:para\s+)?(?:mañana|hoy))?\s*[:—–-]?` +
  String.raw`|no\s+(?:me\s+dejes\s+)?olvid(?:ar|es)(?:\s+(?:mañana|hoy))?` +
  String.raw`|nota\s+para\s+(?:mañana|hoy)\s*[:—–-]?` +
  String.raw`|erinnere\s+mich(?:\s+(?:morgen|heute))?(?:\s+daran)?(?:\s*[,:])?` +
  String.raw`|erinnerung(?:\s+(?:für\s+)?(?:morgen|heute))?\s*[:—–-]?` +
  String.raw`|(?:nicht\s+vergessen|vergiss\s+nicht)(?:\s+(?:morgen|heute))?` +
  String.raw`|notiz\s+f[uü]r\s+(?:morgen|heute)\s*[:—–-]?` +
  String.raw`|rappelle[- ]moi(?:\s+(?:demain|aujourd['’]?hui))?(?:\s+(?:de|d['’]|que))?` +
  String.raw`|rappel(?:\s+(?:pour\s+)?(?:demain|aujourd['’]?hui))?\s*[:—–-]?` +
  String.raw`|ne\s+(?:me\s+laisse\s+)?pas\s+oublier(?:\s+(?:de|d['’]))?` +
  String.raw`|note\s+pour\s+(?:demain|aujourd['’]?hui)\s*[:—–-]?` +
  String.raw`|herinner\s+me(?:\s+er)?(?:\s+(?:morgen|vandaag))?(?:\s+aan)?(?:\s+om)?` +
  String.raw`|herinnering(?:\s+(?:voor\s+)?(?:morgen|vandaag))?\s*[:—–-]?` +
  String.raw`|(?:niet\s+vergeten|vergeet\s+niet)(?:\s+om)?` +
  String.raw`|notitie\s+voor\s+(?:morgen|vandaag)\s*[:—–-]?` +
  String.raw`|ricordami(?:\s+(?:domani|oggi))?(?:\s+(?:di|che))?` +
  String.raw`|promemoria(?:\s+(?:per\s+)?(?:domani|oggi))?\s*[:—–-]?` +
  String.raw`|non\s+(?:farmi\s+)?dimenticare(?:\s+di)?` +
  String.raw`|nota\s+per\s+(?:domani|oggi)\s*[:—–-]?` +
  String.raw`)`;

const REMINDER_EXPLICIT_RE = new RegExp(
  `^${REMINDER_POLITE_PREFIX}${REMINDER_TEMPORAL_PREFIX}${REMINDER_EXPLICIT_CORE}(?![\\p{L}])`,
  'iu'
);

const REMINDER_FUTURE_NEED_CORE = String.raw`(?:` +
  String.raw`(?:tomorrow|tmrw|later\s+today|tonight)[,:\s]+(?:i(?:'ve|\s+have)?\s+)?(?:need|have|got|gotta|should|must|want)\s+to` +
  String.raw`|(?:tomorrow|tmrw|later\s+today|tonight)[,:\s]+i['’]ve\s+got\s+to` +
  String.raw`|(?:i(?:'ve|\s+have)?\s+)?(?:need|have|got|gotta|must)\s+to\s+.+?(?:tomorrow|tmrw|later\s+today|tonight)` +
  String.raw`|завтра[,:\s]+(?:мне\s+)?(?:нужно|надо|необходимо|я\s+долж(?:ен|на))` +
  String.raw`|(?:мне\s+)?(?:нужно|надо|необходимо)\s+.+?завтра` +
  String.raw`|ертең[,:\s]+.+?керек` +
  String.raw`|mañana[,:\s]+(?:tengo\s+que|necesito|debo)` +
  String.raw`|morgen[,:\s]+(?:muss\s+ich|moet\s+ik)` +
  String.raw`|demain[,:\s]+(?:je\s+dois|il\s+faut\s+que\s+je)` +
  String.raw`|domani[,:\s]+devo` +
  String.raw`)`;

const REMINDER_FUTURE_NEED_RE = new RegExp(
  `^${REMINDER_POLITE_PREFIX}${REMINDER_FUTURE_NEED_CORE}(?![\\p{L}])`,
  'iu'
);

// Matches a conjunction/comma boundary right before an embedded reminder clause in a mixed sentence
const EMBEDDED_REMINDER_SPLIT_RE = new RegExp(
  `(?:,\\s*(?:(?:and|also|then|plus|и|а)\\s+)?|\\s+(?:and\\s+(?:also\\s+)?|then\\s+|also\\s+|plus\\s+|и\\s+(?:ещё\\s+|еще\\s+)?|а\\s+(?:ещё\\s+|еще\\s+)?|потом\\s+))(?=(?:(?:please|can\\s+you|could\\s+you|would\\s+you|lazlu|hey\\s+lazlu|lumi|hey\\s+lumi)[,:\\s]+)*(?:${REMINDER_TEMPORAL_PREFIX}${REMINDER_EXPLICIT_CORE}|${REMINDER_FUTURE_NEED_CORE})(?![\\p{L}]))`,
  'giu'
);

// Matches a conjunction/comma boundary inside a reminder right before a clear completed-habit clause
const EMBEDDED_HABIT_AFTER_REMINDER_RE =
  /(?:,\s*(?:(?:and|also|then)\s+)?|\s+(?:and\s+(?:also\s+)?|also\s+))(?=(?:(?:i|we)\s+(?:just\s+|also\s+)?(?:did|went|finished|completed|worked|studied|learned|read|wrote|ran|walked|jogged|swam|cooked|cleaned|played|meditated|lifted|stretched|trained|exercised|weighed)|did\s+\d+|я\s+(?:сделал[аи]?|занимал[асьи]+|позанимал[асьи]+|работал[аи]?|бегал[аи]?|читал[аи]?))(?![\p{L}]))/giu;

function splitReminderSegments(text) {
  let s = String(text || '').trim();
  if (!s) return [];

  // 1. Split on strong sentence / pause boundaries first (preserving commas inside "Tomorrow, I need to...")
  const normalized = s.replace(/\.{2,}|…|\s+[—–]\s+/g, '\n');
  const sentences = normalized
    .split(/(?:\.(?=\s|$)|!(?=\s|$)|\?(?=\s|$)|;|\n)+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const segments = [];
  for (const sentence of sentences) {
    // 2. Split right before any embedded reminder clause in a mixed sentence
    const parts = sentence
      .split(EMBEDDED_REMINDER_SPLIT_RE)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const part of parts) {
      // 3. If a reminder comes first and a completed habit follows (", and I did 30 min yoga"), split before the habit
      const looksReminder = REMINDER_EXPLICIT_RE.test(part) || REMINDER_FUTURE_NEED_RE.test(part);
      if (looksReminder) {
        const subParts = part
          .split(EMBEDDED_HABIT_AFTER_REMINDER_RE)
          .map((p) => p.trim())
          .filter(Boolean);
        segments.push(...subParts);
      } else {
        segments.push(part);
      }
    }
  }

  return segments;
}

function cleanReminderText(rawClause) {
  let s = String(rawClause || '').trim();
  // Strip polite / addressing lead-ins (may repeat, e.g., "Hey Lazlu, please can you...")
  const politeLead = /^(?:hey\s+lazlu|hi\s+lazlu|lazlu|hey\s+lumi|hi\s+lumi|lumi|oh|wait|please|can\s+you|could\s+you|would\s+you|also|and|then|plus|пожалуйста|слушай|лазлу|луми|и|ещё|еще|а\s+ещё|а\s+еще)[,:\s]+/iu;
  for (let i = 0; i < 4; i++) {
    const next = s.replace(politeLead, '').trim();
    if (next === s) break;
    s = next;
  }
  // Strip leading temporal words ("tomorrow", "for tomorrow", "today", "later today", "tonight")
  s = s.replace(/^(?:for\s+|на\s+|para\s+|für\s+|pour\s+|voor\s+|per\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight|завтра|сегодня|вечером|ертең|бүгін|mañana|hoy|morgen|heute|demain|aujourd['’]?hui|vandaag|domani|oggi)[,:\s]+/iu, '').trim();
  // Strip explicit reminder trigger phrase
  const explicitLead = new RegExp(`^${REMINDER_EXPLICIT_CORE}[,:\\s—–-]*`, 'iu');
  s = s.replace(explicitLead, '').trim();
  // Strip any second temporal word right after the trigger ("remind me tomorrow, to ..." -> "to ...")
  s = s.replace(/^(?:(?:for\s+|на\s+)?(?:tomorrow|tmrw|today|later\s+today|later|tonight|завтра|сегодня|вечером|ертең|mañana|morgen|demain|domani)[,:\s]+)?(?:to|about|that|что(?:бы)?|que|de|d['’]|om|di)\s+/iu, '').trim();
  // Strip "I need to / I have to / I've got to / tomorrow I need to" lead-ins
  s = s.replace(/^(?:(?:i['’]ve\s+got\s+to)|(?:i\s+)?(?:need|have|got|gotta|should|must|want)\s+to|мне\s+(?:нужно|надо|необходимо)|я\s+долж(?:ен|на)|нужно|надо|tengo\s+que|necesito|debo|muss\s+ich|moet\s+ik|je\s+dois|il\s+faut\s+que\s+je|devo)\s+/iu, '').trim();
  // Strip trailing temporal words ("tomorrow", "for tomorrow", "today", "later today", "tonight")
  s = s.replace(/\s+(?:for\s+|на\s+|para\s+|für\s+|pour\s+|voor\s+|per\s+)?(?:tomorrow|tmrw|today|later\s+today|tonight|завтра|сегодня|вечером|ертең|mañana|morgen|demain|domani)\s*[.!?]*$/iu, '').trim();
  // Strip Kazakh trailing "керек" after temporal lead-in if present
  s = s.replace(/\s+керек\s*[.!?]*$/iu, '').trim();
  // Strip leading/trailing punctuation
  s = s.replace(/^[.,;:!?\-—–\s]+|[.,;:!?\s]+$/g, '').trim();
  if (!s) return '';
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 140);
}

/**
 * Extracts gentle reminders ("Remind me to...", "Remind me tomorrow to...", "Reminder: ...",
 * "Tomorrow I need to...", "Don't let me forget to...", "Note for tomorrow...")
 * from natural speech/text, returning reminders and any remaining completed-habit transcript.
 */
export function extractRemindersLocal(transcript, options = {}) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return { reminders: [], remainingTranscript: '' };

  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const segments = splitReminderSegments(stripped);
  const reminders = [];
  const kept = [];

  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;

    if (PAST_FORGOT_LOG_RE.test(trimmed)) {
      kept.push(trimmed);
      continue;
    }

    const isReminder = REMINDER_EXPLICIT_RE.test(trimmed) || REMINDER_FUTURE_NEED_RE.test(trimmed);
    if (isReminder) {
      const isTomorrow = TOMORROW_CUE_RE.test(trimmed);
      const text = cleanReminderText(trimmed);
      if (text) {
        reminders.push({
          text,
          date: isTomorrow ? tomorrowKey : todayKey,
          bucket: isTomorrow ? 'tomorrow' : 'today'
        });
        continue;
      }
    }
    kept.push(trimmed);
  }

  return {
    reminders,
    remainingTranscript: kept.join(', ').trim()
  };
}

export function hasTaskIntent(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return false;
  if (SUMMARY_QUERY_RE.test(stripped) && extractDuration(stripped) == null) return false;

  // 0. Gentle reminder intent ("Remind me to...", "Tomorrow I need to...", "Reminder: ...", "Note for tomorrow...")
  if (extractRemindersLocal(stripped).reminders.length > 0) return true;

  if (FEELING_EXCLUSION_RE.test(stripped) && extractDuration(stripped) == null && extractNumericMetric(stripped, areas) == null) return false;

  // 1. Explicit duration, body weight, or generic numeric metric is a strong task/update signal
  if (
    extractDuration(stripped) != null ||
    extractWeight(stripped) != null ||
    extractNumericMetric(stripped, areas) != null
  ) return true;

  // 2. Explicit completed-activity / task phrasing ("I did ...", "forgot to log ...", "went to gym", "log ...")
  if (TASK_ACTION_RE.test(stripped)) return true;
  if (/\bforgot\s+to\s+(?:log|add|record|track)\b/iu.test(stripped)) return true;

  // 3. Follow-up retraction/correction referring to an existing entry logged today
  if (existingTodayEntries.length && (NEGATION_RE.test(stripped) || DELETE_INTENT_RE.test(stripped) || CORRECTION_ANY_RE.test(stripped))) {
    const areaHit = matchArea(stripped, areas);
    if (areaHit.areaId || existingTodayEntries.some(e => tokenize(e.text).some(w => !STOP_WORDS.has(w) && tokenize(stripped).includes(w)))) {
      return true;
    }
  }

  // 4. Direct match against one of the user's custom Focus Areas (not just chatting about Lazlu)
  const areaHit = matchArea(stripped, areas);
  if (areaHit.score >= 3 && !COMPLIMENT_RE.test(stripped) && !HOW_ARE_YOU_RE.test(stripped) && !IDENTITY_HELP_RE.test(stripped)) {
    return true;
  }

  return false;
}

/**
 * Removes pure conversational/compliment/feeling clauses from a mixed message
 * (e.g., "You are so cute Lazlu! I did fitness for 1 hour" -> "I did fitness for 1 hour")
 * so compliments or pure mood notes never leak into Other / Inbox alongside real tasks.
 */
export function extractTaskPortion(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return '';
  const clauses = splitClauses(stripped);
  if (clauses.length <= 1) return stripped;

  const kept = clauses.filter((c) => {
    const isTaskClause = hasTaskIntent(c, areas, existingTodayEntries);
    const isPureChat =
      CALL_LUMI_ONLY_RE.test(c) ||
      (COMPLIMENT_RE.test(c) && !isTaskClause) ||
      (COMFORT_FEELING_RE.test(c) && !isTaskClause) ||
      (inferEnergyLevel(c) != null && !isTaskClause) ||
      (HOW_ARE_YOU_RE.test(c) && !isTaskClause) ||
      (THANKS_RE.test(c) && !isTaskClause) ||
      (GREETING_RE.test(c) && !isTaskClause);
    return !isPureChat;
  });

  return kept.length ? kept.join(', ') : stripped;
}

/**
 * Detects playful companion interactions, emotions, questions, and casual chat.
 * Companion-first: ONLY lets real tasks (hasTaskIntent) create tracker operations;
 * pure words, compliments, feelings, and questions get warm emotional Lazlu replies!
 */
export function detectCompanionIntent(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return null;

  const lang = detectLanguage(stripped);
  const seed = stripped.length + existingTodayEntries.length;
  const isTask = hasTaskIntent(stripped, areas, existingTodayEntries);
  const energy = inferEnergyLevel(stripped);

  // 1. Asking for today's summary ("what did I do today?")
  if (SUMMARY_QUERY_RE.test(stripped) && extractDuration(stripped) == null) {
    return {
      isCompanionOnly: true,
      mood: 'chat',
      lang,
      energy,
      reply: buildDailySummaryReply(lang, areas, existingTodayEntries)
    };
  }

  // 2. Playfully calling Lazlu's name ("Lazlu Lazlu!", "My Lazlu!")
  if (CALL_LUMI_ONLY_RE.test(stripped)) {
    return {
      isCompanionOnly: true,
      mood: 'blush',
      lang,
      energy,
      reply: pickReply('call_lumi', lang, seed)
    };
  }

  // 3. Compliments & affection -> Casper rosy blush!
  if (COMPLIMENT_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'blush',
      lang,
      energy,
      reply: pickReply('blush_compliment', lang, seed)
    };
  }

  // 4. Playful excitement, laughter, dancing/spinning -> sunny joyful twirl!
  if (PLAYFUL_JOY_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'joy',
      lang,
      energy: energy || 'high',
      reply: pickReply('playful_joy', lang, seed)
    };
  }

  // 5. Tired, sad, stressed, low energy, resting day -> calm comforting empathy (never guilt-tripping!)
  if (COMFORT_FEELING_RE.test(stripped) || energy === 'low') {
    const lowWithTaskReply = lang === 'ru'
      ? 'Береги себя сегодня — я записала это, и даже маленький шаг на невысокой энергии очень важен.'
      : 'Got it tucked in for you. Even small steps count on a low-energy day — rest when you need to.';
    return {
      isCompanionOnly: !isTask,
      mood: 'comfort',
      lang,
      energy: 'low',
      reply: isTask ? lowWithTaskReply : pickReply('comfort_empathy', lang, seed)
    };
  }

  // 6. "How are you Lazlu?"
  if (HOW_ARE_YOU_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'chat',
      lang,
      energy,
      reply: pickReply('how_are_you', lang, seed)
    };
  }

  // 7. Identity / "Who are you?" / "What can you do?"
  if (IDENTITY_HELP_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'chat',
      lang,
      energy,
      reply: pickReply('identity_help', lang, seed)
    };
  }

  // 8. Cheer me up / motivation
  if (CHEER_ME_UP_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'joy',
      lang,
      energy,
      reply: pickReply('cheer_up', lang, seed)
    };
  }

  // 9. Thanks -> shy blush!
  if (THANKS_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'blush',
      lang,
      energy,
      reply: pickReply('thanks', lang, seed)
    };
  }

  // 10. Greetings / good night
  if (GREETING_RE.test(stripped) && !isTask) {
    const isNight = /good\s+night|спокойной\s+ночи|қайырлы\s+түн|welterusten|buenas\s+noches|gute\s+nacht|bonne\s+nuit/iu.test(stripped);
    return {
      isCompanionOnly: true,
      mood: 'chat',
      lang,
      energy,
      reply: pickReply(isNight ? 'goodnight' : 'greeting', lang, seed)
    };
  }

  // 11. Conversational fallback: if there is NO task intent ("I did...", duration, area, etc.),
  // respond warmly as a companion instead of dumping casual words into Other / Inbox!
  if (!isTask) {
    return {
      isCompanionOnly: true,
      unsure: !/[?？]\s*$/.test(stripped),
      mood: 'chat',
      lang,
      energy,
      reply: pickReply('casual_chat', lang, seed)
    };
  }

  return null;
}

/**
 * Builds the upgraded anti-guilt AI companion prompt with generic metrics,
 * temporal date parsing, quiet energy inference, and cold-start focus area suggestions.
 */
export function buildCompanionAiPrompt(transcript, areas = [], existingTodayEntries = [], options = {}) {
  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const activeKey = options.activeDate || todayKey;
  const isColdStart = !areas.length;

  const areasList = areas.length
    ? areas.map(formatAreaPromptLine).join('\n')
    : '(No focus areas created yet. Log real activities in "__inbox__" AND suggest 2-4 clean focus areas in "suggestedAreas" tailored to what the user just shared.)';

  const existingList = existingTodayEntries.length
    ? existingTodayEntries.map(e => {
        const areaName = areas.find(a => a.id === e.areaId)?.name || 'Other / Inbox';
        const mVal = e.metricValue ?? e.kg ?? null;
        const mUnit = e.metricUnit ?? (e.kg != null ? 'kg' : null);
        return `- id: "${e.id}", date: "${e.date || activeKey}", areaId: "${e.areaId}" (${areaName}), text: "${e.text}", min: ${e.min ?? 'null'}, metricValue: ${mVal ?? 'null'}, metricUnit: ${mUnit ? `"${mUnit}"` : 'null'}`;
      }).join('\n')
    : '(None logged yet for this day.)';

  return `You are Lazlu, a calm, warm, loyal Casper-inspired friendly white spirit companion in an anti-guilt daily habit tracker.
You understand EVERY language and always reply naturally in the exact same language as the user.

TODAY'S DATE: ${todayKey}
TOMORROW'S DATE: ${tomorrowKey}
CURRENTLY VIEWED DATE: ${activeKey}

USER'S CUSTOM FOCUS AREAS:
${areasList}

ENTRIES ALREADY LOGGED:
${existingList}

Return ONLY a single valid JSON object (no markdown fences, no extra text) with these exact keys:
{
  "reply": "Warm, concise, grounded 1-2 sentence reply from Lazlu in the user's language (suitable to speak aloud). If logging to a past date like yesterday or setting a reminder, gently confirm.",
  "mood": "blush" | "joy" | "comfort" | "chat" | "happy",
  "lang": "2-letter ISO language code of the user's message, e.g. en, ru, kk, nl, es, de, fr",
  "energy": "low" | "steady" | "high" | null,
  "suggestedAreas": ${isColdStart ? '[ /* 2-4 clean focus area objects: { "name", "icon", "description", "goalDays": 3-5, "metric": { "enabled": boolean, "unit": string, "mode": "sum"|"latest", "target": number|null } } */ ]' : '[]'},
  "reminders": [ /* gentle reminders for future/to-do requests ("Remind me to...", "Remind me tomorrow to...", "Reminder: ...", "Tomorrow I need to...", "Tomorrow I have to...", "Don't let me forget to...", "Note for tomorrow...", and equivalents in any language): { "text": "concise reminder", "date": "${todayKey}" | "${tomorrowKey}" } */ ],
  "operations": [ ...tracker operations ONLY for real completed tasks/activities or updates/deletes, otherwise []... ]
}

ANTI-GUILT & TONE RULES:
- NEVER use shame-based words ("failed", "missed", "broken streak", "overdue", "behind", "lazy").
- Use warm, loyal, grounded phrasing ("resting", "restarting", "steady week", "showing up counts").
- Keep "reply" concise (1-2 calm sentences). Never lecture or push harder.
- On low-energy days ("exhausted", "tired", "stressed", "resting"), set "energy": "low", "mood": "comfort", and gently acknowledge rest and small wins.

EMOTION RULES:
- "blush": compliments, praise, affection ("my Lazlu is cute", "Lazlu Lazlu!", "love you", sweet thanks).
- "joy": excitement, laughter, happy news, playful requests.
- "comfort": user feels tired, sad, stressed, sick, lonely, overwhelmed, or had a tough/resting day.
- "chat": greetings, "how are you", general conversation, questions, daily summary.
- "happy": confirming logged tasks or saved reminders.

STRICT TASK, REMINDER, NUMERIC & TEMPORAL RULES:
- GENTLE REMINDERS: Any request to remember or do something later — including "Remind me to...", "Remind me tomorrow to...", "Reminder: ...", "Tomorrow I need to...", "Tomorrow I have to...", "Don't let me forget to...", "Don't forget to...", "Note for tomorrow...", "Remember to...", or equivalents in any language (Russian "Напомни...", "Завтра мне нужно...", Spanish "Recuérdame...", German "Erinnere mich...", French "Rappelle-moi...", Dutch "Herinner me...", Italian "Ricordami...", Kazakh "Еске сал...") — MUST go into "reminders":
  * Set "date" to "${tomorrowKey}" if tomorrow is mentioned, otherwise "${todayKey}".
  * Strip the trigger phrase so "text" is clean and concise (e.g. "Buy groceries", "Call mom").
  * NEVER put uncompleted reminders into "operations" as completed habits.
- MIXED SENTENCES: If a message contains BOTH a completed habit AND a reminder, split them cleanly into BOTH "operations" AND "reminders":
  * Example 1: "Remind me tomorrow to buy groceries" -> "operations": [], "reminders": [{"text": "Buy groceries", "date": "${tomorrowKey}"}]
  * Example 2: "Did 45 minutes at the gym, and remind me tomorrow to buy groceries" -> "operations": [{"action":"add",...gym, "min":45...}], "reminders": [{"text": "Buy groceries", "date": "${tomorrowKey}"}]
  * Example 3: "Did 30 min Italian study and remind me to call mom" -> "operations": [{"action":"add",...Italian study, "min":30...}], "reminders": [{"text": "Call mom", "date": "${todayKey}"}]
- ONLY add items to "operations" when the user reports a completed activity/task OR corrects/updates/deletes an existing logged entry.
- For pure conversation, feelings ("I'm tired"), compliments, or questions, return "operations": [] and "reminders": [].
- Temporal routing: default "date" is "${activeKey}". If the user mentions "yesterday", "last night", "2 days ago", or a past weekday, set "date" to the exact YYYY-MM-DD relative to TODAY'S DATE ${todayKey} and gently confirm that date in "reply".
- Generic numeric tracking: extract natural numbers & units into "metricValue" and "metricUnit" (e.g., "45 minutes at the gym" -> min: 45, and if area tracks min also metricValue: 45, metricUnit: "min"; "weighed 68.4 kg" -> metricValue: 68.4, metricUnit: "kg", kg: 68.4; "read 20 pages" -> metricValue: 20, metricUnit: "pages"; "6 glasses of water" -> metricValue: 6, metricUnit: "glasses").
- Each item in "operations" must have keys:
  "action": "add" | "update" | "delete",
  "targetId": existing entry id string (for "update"/"delete") or null,
  "areaId": matching focus area id or "${INBOX_ID}",
  "date": "YYYY-MM-DD",
  "suggestedAreaName": short 1-3 word suggested area name ONLY when areaId is "${INBOX_ID}" else null,
  "text": concise clean activity summary in the user's language (no retracted durations, temporal words, or filler),
  "min": integer minutes or null,
  "metricValue": positive number or null,
  "metricUnit": string unit or null,
  "kg": body weight number (only if kg) or null,
  "note": short update note or null.
- Resolve mid-sentence and follow-up self-corrections by updating the existing entry instead of duplicating.

USER MESSAGE:
${transcript}`;
}

function normalizeReminderDate(rawDate, rawBucket, textHint, todayKey, tomorrowKey) {
  const d = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const combined = `${d} ${String(rawBucket || '')}`.trim();
  if (TOMORROW_CUE_RE.test(combined)) return tomorrowKey;
  if (/\b(?:today|сегодня|бүгін|hoy|heute|vandaag|oggi)\b/iu.test(combined)) return todayKey;
  if (textHint && TOMORROW_CUE_RE.test(textHint)) return tomorrowKey;
  return todayKey;
}

function normalizeAiRemindersList(rawReminders, todayKey, tomorrowKey) {
  const list = Array.isArray(rawReminders)
    ? rawReminders
    : (rawReminders && typeof rawReminders === 'object' ? [rawReminders] : (typeof rawReminders === 'string' && rawReminders.trim() ? [rawReminders] : []));

  const out = [];
  for (const item of list) {
    if (out.length >= 6) break;
    if (typeof item === 'string') {
      const cleaned = cleanReminderText(item) || item.trim().slice(0, 140);
      if (!cleaned) continue;
      out.push({
        text: cleaned,
        date: TOMORROW_CUE_RE.test(item) ? tomorrowKey : todayKey
      });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const rawText = item.text ?? item.title ?? item.task ?? item.content ?? item.label ?? '';
    const trimmed = String(rawText).trim();
    if (!trimmed) continue;
    const rawDate = item.date ?? item.dueDate ?? item.targetDate ?? item.when ?? '';
    const rawBucket = item.bucket ?? item.day ?? '';
    const date = normalizeReminderDate(rawDate, rawBucket, trimmed, todayKey, tomorrowKey);
    const strippedText = (REMINDER_EXPLICIT_RE.test(trimmed) || REMINDER_FUTURE_NEED_RE.test(trimmed))
      ? (cleanReminderText(trimmed) || trimmed)
      : trimmed;
    out.push({
      text: strippedText.slice(0, 140),
      date
    });
  }
  return out;
}

function normalizeReminderCompare(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reconciles an AI companion response against deterministic local reminder detection so
 * clear reminder phrases ("Remind me tomorrow to...", "Note for tomorrow...", mixed sentences)
 * are never dropped or accidentally logged as completed habits in AI mode.
 */
export function reconcileAiReminders(aiResp, transcript, options = {}) {
  if (!aiResp || typeof aiResp !== 'object') return aiResp;
  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const local = extractRemindersLocal(transcript, { todayDate: todayKey });
  const existingReminders = Array.isArray(aiResp.reminders) ? [...aiResp.reminders] : [];
  const operations = Array.isArray(aiResp.operations) ? [...aiResp.operations] : [];

  if (!local.reminders.length && !existingReminders.length) {
    return { ...aiResp, reminders: existingReminders, operations };
  }

  let addedMissing = false;
  for (const loc of local.reminders) {
    const locNorm = normalizeReminderCompare(loc.text);
    const alreadyPresent = existingReminders.some((r) => {
      const rNorm = normalizeReminderCompare(r.text);
      return rNorm === locNorm || (locNorm.length >= 4 && (rNorm.includes(locNorm) || locNorm.includes(rNorm)));
    });
    if (!alreadyPresent) {
      existingReminders.push({ text: loc.text, date: loc.date });
      addedMissing = true;
    }
  }

  // Strip any false-positive "add" operation that actually duplicates a reminder instead of a completed habit
  const remNorms = existingReminders.map((r) => normalizeReminderCompare(r.text)).filter(Boolean);
  const filteredOps = operations.filter((op) => {
    if (op.action !== 'add') return true;
    const opRaw = String(op.text || '').trim();
    if (!opRaw) return true;
    if (REMINDER_EXPLICIT_RE.test(opRaw) || REMINDER_FUTURE_NEED_RE.test(opRaw)) return false;
    const opNorm = normalizeReminderCompare(opRaw);
    const opCleanedNorm = normalizeReminderCompare(cleanReminderText(opRaw));
    const matchesReminder = remNorms.some((rn) =>
      rn && (opNorm === rn || opCleanedNorm === rn)
    );
    // Keep only if it has an explicit completed-habit signal (duration or numeric metric)
    if (matchesReminder && op.min == null && op.metricValue == null && op.kg == null) {
      return false;
    }
    return true;
  });

  const mood = addedMissing && aiResp.mood === 'chat' ? 'happy' : aiResp.mood;

  return {
    ...aiResp,
    mood,
    reminders: existingReminders.slice(0, 6),
    operations: filteredOps,
    remindersAugmented: addedMissing
  };
}

export function parseAiCompanionResponse(rawText, areas = [], existingTodayEntries = [], options = {}) {
  const cleaned = String(rawText || '').replace(/```json|```/gi, '').trim();
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const todayKey = options.todayDate || formatDateKeyLocal(new Date());
  const tomorrowKey = shiftDateKey(todayKey, 1);

  if (objStart >= 0 && objEnd > objStart && (arrStart < 0 || objStart < arrStart)) {
    const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
    const opsRaw = Array.isArray(parsed.operations) ? parsed.operations : [];
    const operations = opsRaw.length
      ? parseAiOperations(JSON.stringify(opsRaw), areas, existingTodayEntries, options)
      : [];
    const rawRemSource = parsed.reminders ?? parsed.reminder ?? [];
    const reminders = normalizeAiRemindersList(rawRemSource, todayKey, tomorrowKey);
    const mood = ['blush', 'joy', 'comfort', 'happy', 'chat'].includes(parsed.mood)
      ? parsed.mood
      : (operations.length || reminders.length ? 'happy' : 'chat');
    const energy = ['low', 'steady', 'high'].includes(parsed.energy) ? parsed.energy : null;

    const palette = ['#0f766e', '#2563eb', '#16a34a', '#d97706', '#0891b2', '#ea580c', '#4f46e5'];
    const suggestedAreas = Array.isArray(parsed.suggestedAreas)
      ? parsed.suggestedAreas
          .filter((a) => a && typeof a === 'object' && typeof a.name === 'string' && a.name.trim())
          .slice(0, 4)
          .map((a, idx) => {
            const m = a.metric && typeof a.metric === 'object' ? a.metric : null;
            const mEnabled = Boolean(m?.enabled && m?.unit);
            const targetNum = m?.target != null && m.target !== '' ? Number(m.target) : null;
            return {
              name: String(a.name).trim().slice(0, 40),
              icon: String(a.icon || '✨').replace(/[<>&"']/g, '').trim().slice(0, 14) || '✨',
              color: palette[idx % palette.length],
              description: String(a.description || '').trim().slice(0, 160),
              goalDays: Math.max(0, Math.min(7, parseInt(a.goalDays, 10) || 3)),
              metric: mEnabled
                ? {
                    enabled: true,
                    unit: String(m.unit).trim().slice(0, 18),
                    mode: m.mode === 'latest' ? 'latest' : 'sum',
                    target: Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null
                  }
                : { enabled: false, unit: '', mode: 'sum', target: null },
              fromUser: true
            };
          })
      : [];

    const resp = {
      reply: parsed.reply ? String(parsed.reply).trim() : null,
      mood,
      lang: typeof parsed.lang === 'string' ? parsed.lang.slice(0, 5).toLowerCase() : detectLanguage(parsed.reply || ''),
      energy,
      suggestedAreas,
      reminders,
      operations
    };
    return options.transcript ? reconcileAiReminders(resp, options.transcript, options) : resp;
  }

  const operations = parseAiOperations(cleaned, areas, existingTodayEntries, options);
  const fallbackResp = { reply: null, mood: 'happy', lang: 'en', energy: null, suggestedAreas: [], reminders: [], operations };
  return options.transcript ? reconcileAiReminders(fallbackResp, options.transcript, options) : fallbackResp;
}

export async function askLumiWithAI(transcript, areas, existingTodayEntries, apiKey, fetchImpl = fetch, options = {}) {
  if (!apiKey) return null;
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return { reply: null, mood: 'chat', lang: 'en', energy: null, suggestedAreas: [], reminders: [], operations: [] };

  const prompt = buildCompanionAiPrompt(stripped, areas, existingTodayEntries, options);
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: DEFAULT_AI_MODEL,
      max_tokens: 1024,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch (_) {}
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const rawText = (data.content || []).map(c => c.text || '').join('');
  return parseAiCompanionResponse(rawText, areas, existingTodayEntries, { ...options, transcript: stripped });
}

export const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash'];

/**
 * Calls Google's free-tier Gemini API directly from the browser using the user's Gemini API key.
 * Automatically falls back to the next model in DEFAULT_GEMINI_MODELS on 404/unsupported.
 */
export async function askLumiWithGemini(transcript, areas, existingTodayEntries, apiKey, fetchImpl = fetch, options = {}) {
  if (!apiKey) return null;
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return { reply: null, mood: 'chat', lang: 'en', energy: null, suggestedAreas: [], reminders: [], operations: [] };

  const prompt = buildCompanionAiPrompt(stripped, areas, existingTodayEntries, options);
  let lastErr = null;

  for (const model of DEFAULT_GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.4,
          maxOutputTokens: 1024
        }
      })
    });

    if (res.ok) {
      const data = await res.json();
      const rawText = (data.candidates?.[0]?.content?.parts || [])
        .map(p => p.text || '')
        .join('');
      return parseAiCompanionResponse(rawText, areas, existingTodayEntries, { ...options, transcript: stripped });
    }

    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch (_) {}
    lastErr = new Error(detail);
    lastErr.status = res.status;

    // Only retry next model on 404/model-unavailable; stop immediately on bad key (400/401/403) or rate limit (429)
    if (res.status !== 404) break;
  }

  throw lastErr || new Error('Gemini request failed');
}



