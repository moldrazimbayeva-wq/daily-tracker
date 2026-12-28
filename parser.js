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

    if (score > bestScore) {
      bestScore = score;
      bestId = area.id;
    }
  }

  // Weight-only mentions match any area that tracks weight
  if (!bestId && extractWeight(text) != null) {
    const weightArea = areas.find(a => a.tracksWeight);
    if (weightArea) return { areaId: weightArea.id, score: 2 };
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
  'worked', 'tried', 'attended', 'took', 'taking', 'called', 'talked', 'spoke'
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
export function parseTranscriptLocal(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return [];

  const clauses = splitClauses(stripped);
  if (!clauses.length) return [];

  const areaById = new Map(areas.map(a => [a.id, a]));
  const operations = []; // list of { action, targetId, areaId, text, min, kg, suggestedAreaName, note }

  // Pre-analyze every clause so we can look ahead cleanly
  const analyzed = clauses.map((raw) => {
    const inline = resolveInlineCorrection(raw);
    const effectiveRaw = inline ? inline.text : raw;
    const min = inline && inline.min != null ? inline.min : extractDuration(effectiveRaw);
    const kg = extractWeight(effectiveRaw);
    const areaHit = matchArea(effectiveRaw, areas);
    const hasCorrCue = Boolean(inline?.isCorrection) || CORRECTION_ANY_RE.test(raw);
    const isNeg = !inline && NEGATION_RE.test(raw);
    const isDelVerb = DELETE_INTENT_RE.test(raw);
    const isRepLead = REPLACEMENT_LEAD_RE.test(raw.replace(CORRECTION_START_RE, '').trim());
    const hasContent = hasMeaningfulContent(effectiveRaw);
    const isPureFiller = !areaHit.areaId && min == null && kg == null && !hasContent;

    return {
      raw,
      effectiveRaw,
      min,
      kg,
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
        (!next.areaId && (next.min != null || next.kg != null)) ||
        (seg.areaId && next.areaId === seg.areaId) ||
        (!next.hasContent && next.min != null)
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
      if (draftIdx >= 0 && (seg.areaId || seg.min != null || pendingCorr?.active)) {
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
            text: existing.text,
            min: existing.min ?? null,
            kg: existing.kg ?? null,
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
    const isDurationOnlyFollowup = !seg.areaId && !seg.hasContent && (seg.min != null || seg.kg != null);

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
        if (seg.areaId && seg.areaId !== target.areaId) {
          target.areaId = seg.areaId;
          target.suggestedAreaName = null;
        }
        // Refresh text cleanly if the correction also gave a better activity description
        if (seg.hasContent && !seg.isRepLead) {
          target.text = buildDisplayText(seg.effectiveRaw, areaById.get(target.areaId), target.min, target.text);
        } else {
          // Ensure stale duration numbers aren't lingering in target.text
          target.text = buildDisplayText(target.text, areaById.get(target.areaId), target.min, target.text);
        }
        pendingCorr = null;
        continue;
      }

      // Otherwise check today's already-logged entries (follow-up self-correction!)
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
        const newText = (seg.hasContent && !seg.isRepLead && !seg.isPureFiller)
          ? buildDisplayText(seg.effectiveRaw, areaObj, newMin, existing.text)
          : existing.text;

        // Avoid pushing duplicate update ops for the same existing entry in one pass
        const prevUpdate = operations.find(op => op.action === 'update' && op.targetId === existing.id);
        if (prevUpdate) {
          prevUpdate.areaId = newAreaId;
          prevUpdate.min = newMin;
          prevUpdate.kg = newKg;
          prevUpdate.text = newText;
        } else {
          operations.push({
            action: 'update',
            targetId: existing.id,
            areaId: newAreaId,
            text: newText,
            min: newMin,
            kg: newKg,
            suggestedAreaName: null,
            note: buildUpdateNote(existing, { min: newMin, kg: newKg, areaId: newAreaId }, areaById)
          });
        }
        pendingCorr = null;
        continue;
      }

      // Correction cue used for a brand-new item not logged yet — clear pending and add normally
      pendingCorr = null;
    }

    // 4. Normal new activity item
    const areaId = seg.areaId || INBOX_ID;
    const areaObj = areaById.get(areaId);
    const displayText = buildDisplayText(seg.effectiveRaw, areaObj, seg.min, null);
    if (!displayText && seg.min == null && seg.kg == null) continue;

    operations.push({
      action: 'add',
      targetId: null,
      areaId,
      text: displayText,
      min: seg.min,
      kg: seg.kg,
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
  if (existing.kg !== next.kg && next.kg != null) {
    parts.push(`${existing.kg ? existing.kg + ' kg → ' : ''}${next.kg} kg`);
  }
  if (existing.areaId !== next.areaId) {
    const targetName = areaById.get(next.areaId)?.name || 'Other / Inbox';
    parts.push(`moved to ${targetName}`);
  }
  return parts.length ? `Updated (${parts.join(', ')})` : 'Updated existing entry';
}

/**
 * Builds the Anthropic prompt with the user's custom focus areas and today's existing entries.
 */
export function buildAiPrompt(transcript, areas = [], existingTodayEntries = []) {
  const areasList = areas.length
    ? areas.map(a => `- id: "${a.id}", name: "${a.name}"${a.description ? `, hints: "${a.description}"` : ''}${a.tracksWeight ? ' (tracks body weight kg)' : ''}`).join('\n')
    : '(The user has not created any focus areas yet. Put all activities in "__inbox__" with a helpful suggestedAreaName.)';

  const existingList = existingTodayEntries.length
    ? existingTodayEntries.map(e => {
        const areaName = areas.find(a => a.id === e.areaId)?.name || 'Other / Inbox';
        return `- id: "${e.id}", areaId: "${e.areaId}" (${areaName}), text: "${e.text}", min: ${e.min ?? 'null'}, kg: ${e.kg ?? 'null'}`;
      }).join('\n')
    : '(None logged yet today.)';

  return `You are a friendly, accurate personal daily tracker assistant.
Analyze the user's spoken/typed note and convert it into structured tracker operations.

USER'S CUSTOM FOCUS AREAS:
${areasList}

ENTRIES ALREADY LOGGED TODAY:
${existingList}

RULES:
1. Return ONLY a valid JSON array (no markdown fences, no commentary) of operation objects with these exact keys:
   - "action": "add" | "update" | "delete"
   - "targetId": string id from ENTRIES ALREADY LOGGED TODAY (required for "update" and "delete"; null for "add")
   - "areaId": one of the focus area ids above, OR "${INBOX_ID}" if the activity does not clearly fit any of the user's created focus areas
   - "suggestedAreaName": short 1-3 word suggested focus area name (in the user's language) ONLY when areaId is "${INBOX_ID}", otherwise null
   - "text": clean, concise summary of the activity in the same language as the note (do NOT include filler like "oh sorry" or retracted durations)
   - "min": total duration in minutes as an integer (e.g., "two hours" -> 120, "an hour and a half" -> 90), or null if no duration mentioned
   - "kg": body weight in kg as a number, or null
   - "note": short human-readable note for updates/deletes (e.g., "Updated from 1h to 2h"), or null
2. Mid-sentence self-correction: If the user corrects themselves inside this note (e.g. "I did fitness for 1 hour... oh sorry, I didn't do 1 hour, it was 2 hours"), emit ONLY the single corrected version and NEVER double-count or keep the retracted number.
3. Follow-up self-correction: If the user is correcting, changing, or retracting an entry already in ENTRIES ALREADY LOGGED TODAY, use "action": "update" (or "delete") with its exact "targetId" so the existing entry is overwritten instead of duplicated.
4. Never invent focus area ids that are not listed above. If an activity doesn't fit any listed focus area, use "${INBOX_ID}".

USER NOTE:
${transcript}`;
}

/**
 * Safely parses and validates the JSON array returned by an AI model.
 */
export function parseAiOperations(rawText, areas = [], existingTodayEntries = []) {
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
      // Downgrade invalid update target to add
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
    const kgNum = item.kg != null && item.kg !== '' ? Number(item.kg) : null;

    result.push({
      action: effectiveAction,
      targetId: existing ? existing.id : null,
      areaId,
      suggestedAreaName: areaId === INBOX_ID
        ? String(item.suggestedAreaName || suggestAreaName(text)).slice(0, 32)
        : null,
      text: text || existing?.text || 'Activity',
      min: Number.isFinite(minNum) && minNum > 0 ? minNum : null,
      kg: Number.isFinite(kgNum) && kgNum > 0 ? kgNum : null,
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

/* ---------------- Lumi Companion Chat, Compliments & Multilingual Brain ---------------- */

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
  /(?:^|[^\p{L}])(?:cute|cutie|cutie\s+pie|sweetie\s+pie|my\s+pie|sweetie|honey|sweetheart|cupcake|muffin|pumpkin|sunshine|bestie|pookie|baby|babe|adorable|sweet|sweetest|kind|kindest|angel|precious|darling|good\s+(?:job|ghost|buddy|spirit|lumi|girl|boy)|love\s+(?:you|u|lumi|my\s+lumi)|i\s+like\s+(?:you|lumi)|my\s+(?:lumi|loomi|lumie|little\s+ghost|ghost|buddy|love)|милая|милый|добрая|добрый|умница|молодец|люблю\s+тебя|обожаю|ты\s+лучшая|ты\s+лучший|красавица|лапочка|солнышко|зайка|котик|lief|schattig|schatje|je\s+bent\s+de\s+beste|linda|lindo|cari[ñn]o|te\s+quiero|eres\s+genial|s[uü][sß]|schatz|ich\s+mag\s+dich|mignon|mignonne|gentil|gentille|mon\s+chou|je\s+t'aime|сүйкімді|жаным|жақсысың)(?![\p{L}])/iu;

const PRAISE_ADJ_RE =
  /(?:^|[^\p{L}])(?:pretty|lovely|beautiful|smart|clever|genius|amazing|awesome|wonderful|best|great|helpful|cool|fine|nice|хорошая|хороший|классная|классный|крутая|супер|geweldig|knap|bonita|bonito|incre[ií]ble|wunderbar|lieb|nett|керемет|әдемі)(?![\p{L}])/iu;

const ADDRESS_LUMI_RE =
  /(?:^|[^\p{L}])(?:you|you're|u|lumi|loomi|lumie|lummy|луми|ты|тебя|тебе|jij|je|t[uú]|eres|du|tu|сен)(?![\p{L}])/iu;

const COMPLIMENT_RE = {
  test(s) {
    return DIRECT_AFFECTION_RE.test(s) || (PRAISE_ADJ_RE.test(s) && ADDRESS_LUMI_RE.test(s));
  }
};

const CALL_LUMI_ONLY_RE =
  /^(?:(?:hey|hi|hello|oh|yo|aww+|heyy+|my|little|sweet|привет|эй|ой|моя|мой|hoi|hola|hallo|salut|сәлем)[\s,!?.]*)?(?:lumi|loomi|lumie|lummy|луми)(?:[\s,!?.]+(?:lumi|loomi|lumie|lummy|луми))*[\s,!?.]*$/iu;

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
      "Hehe, stop it — you're making Lumi turn bright pink! You're the sweetest!",
      "Aww, my heart is sparkling! Lumi is blushing so much right now!"
    ],
    ru: [
      'Ой, не смущай меня — Луми вся покраснела и закружилась! Спасибо, друг!',
      'Хи-хи, я прямо розовею от радости! Ты такой добрый!',
      'Ах, спасибо! Луми сейчас светится, кружится и вся краснеет!'
    ],
    kk: [
      'Ой, ұялтып жібердің ғой — Луми қызарып кетті! Рахмет, досым!',
      'Хи-хи, көп рахмет! Луми өте қуанышты!'
    ],
    nl: [
      'Aww, wat lief! Lumi wordt helemaal roze en draait een rondje van blijdschap!',
      'Hihi, dankjewel! Nu bloost Lumi helemaal!'
    ],
    es: [
      '¡Ay, qué lindo! ¡Haces que Lumi se ponga toda rosita y dé vueltas de alegría! ¡Gracias!',
      '¡Jiji, me estoy sonrojando! ¡Eres muy amable!'
    ],
    de: [
      'Aww, hör auf — Lumi wird ganz rosa und dreht sich vor Freude! Danke, mein Freund!',
      'Hihi, jetzt werde ich ganz rot! Wie lieb von dir!'
    ],
    fr: [
      'Aww, arrête — tu fais rougir Lumi tout en rose ! Merci !',
      'Hihi, je rougis et je tournoie de joie ! Tu es tellement gentil !'
    ]
  },
  call_lumi: {
    en: [
      "Hehe, yes? Lumi is right here and blushing! What's on your mind?",
      "Ooh, you called me! Lumi is floating right beside you — tell me anything!",
      "Lumi, Lumi! Hehe, I'm here and glowing! How can I help you today?"
    ],
    ru: [
      'Хи-хи, да-да! Луми прямо здесь! Что расскажешь?',
      'Ой, ты меня позвал! Луми рядом — слушаю тебя!'
    ],
    kk: ['Хи-хи, иә! Луми осында! Не жаңалық бар?'],
    nl: ['Hihi, ja? Lumi is hier! Vertel maar!'],
    es: ['¡Jiji, sí! ¡Lumi está aquí mismito! ¿Qué me cuentas?'],
    de: ['Hihi, ja? Lumi ist genau hier! Was gibt es Neues?'],
    fr: ['Hihi, oui ? Lumi est juste là ! Quoi de neuf ?']
  },
  playful_joy: {
    en: [
      "Wheee! Look at Lumi twirl! I love seeing you in such a bright mood!",
      "Hehe, yay! Lumi is doing a happy little loop-de-loop for you!",
      "Woohoo! That makes Lumi glow like a little star! Tell me more!"
    ],
    ru: [
      'Уиии! Смотри, как Луми кружится! Обожаю, когда у тебя такое классное настроение!',
      'Хи-хи, ура! Луми прямо сияет и танцует в воздухе для тебя!'
    ],
    kk: ['Уиии! Луми қуанып айналып билеп жатыр! Көңіл-күйің керемет екен!'],
    nl: ['Joepie! Kijk Lumi eens ronddraaien! Wat fijn om je zo vrolijk te horen!'],
    es: ['¡Yupi! ¡Mira cómo gira Lumi! ¡Me encanta verte tan feliz!'],
    de: ['Juhu! Schau mal, wie Lumi sich dreht! Wie schön, dass du so gut drauf bist!'],
    fr: ['Youpi ! Regarde Lumi tournoyer ! J’adore te voir si joyeux !']
  },
  comfort_empathy: {
    en: [
      "Aww, come here friend… it's totally okay to rest. Lumi is floating right beside you, take a gentle breath.",
      "I hear you, friend. Tough days happen — be soft with yourself tonight. Lumi is always here for you.",
      "Sending you the warmest little ghost hug. You don't have to do everything today — just breathe."
    ],
    ru: [
      'Ой, иди сюда, друг… Отдыхать — это совершенно нормально. Луми рядом, сделай спокойный вдох.',
      'Я тебя слышу, друг. Бывают непростые дни — побереги себя сегодня. Луми всегда рядом.',
      'Посылаю тебе самые тёплые объятия. Тебе не нужно успевать всё сегодня — просто передохни.'
    ],
    kk: ['Жаным-ау, демалу өте маңызды. Луми әрқашан сенің жаныңда — терең тыныс ал.'],
    nl: ['Aww, kom maar even op adem. Het is helemaal oké om rust te nemen — Lumi is bij je.'],
    es: ['Ay, amigo… está totalmente bien descansar. Lumi está aquí contigo, respira despacito.'],
    de: ['Aww, komm mal her… es ist völlig okay auszuruhen. Lumi ist genau bei dir.'],
    fr: ['Aww, viens là… c’est tout à fait normal de te reposer. Lumi est juste à côté de toi.']
  },
  how_are_you: {
    en: [
      "Lumi is doing wonderfully — feeling light, floaty, and happy! How are you doing today?",
      "I'm glowing and feeling great! Lumi is always kind and ready for you. How's your day?",
      "Lumi is fine and floating happily! Tell me how your day is going, friend."
    ],
    ru: [
      'У Луми всё замечательно — парю от радости и вся свечусь! А как у тебя дела?',
      'Луми в прекрасном настроении! Как проходит твой день, друг?'
    ],
    kk: ['Лумиде бәрі керемет, қуанып ұшып жүрмін! Өзің қалайсың, досым?'],
    nl: ['Met Lumi gaat het super — lekker licht en vrolijk! Hoe gaat het met jou vandaag?'],
    es: ['¡Lumi está súper bien, flotando de alegría! ¿Y tú cómo estás hoy?'],
    de: ['Lumi geht es wunderbar — ganz leicht und fröhlich! Wie geht es dir heute?'],
    fr: ['Lumi va à merveille — toute légère et joyeuse ! Et toi, comment vas-tu ?']
  },
  identity_help: {
    en: [
      "I'm Lumi, your friendly floating companion! Chat with me anytime in any language, or say things like 'I did fitness for 1 hour' and I'll tuck them neatly into your sections!"
    ],
    ru: [
      'Я Луми — твой добрый летающий помощник! Со мной можно просто болтать на любом языке, а если скажешь «я занимался фитнесом 1 час», я аккуратно запишу это в нужный раздел!'
    ],
    kk: ['Мен Лумимін — сенің мейірімді көмекшің! Кез келген тілде сөйлесе аласың, ал «мен 1 сағат жаттығу жасадым» десең, бөлімге сақтап қоямын!'],
    nl: ['Ik ben Lumi, jouw vriendelijke zwevende maatje! Klets lekker met me, of zeg bijvoorbeeld "ik heb 1 uur gesport" en ik zet het netjes in je secties!'],
    es: ['¡Soy Lumi, tu amigable compañero flotante! Habla conmigo cuando quieras, o dime "hice ejercicio 1 hora" y lo guardaré ordenadito.'],
    de: ['Ich bin Lumi, dein freundlicher kleiner Geist! Plaudere einfach mit mir oder sag "ich habe 1 Stunde trainiert" und ich sortiere es für dich ein.'],
    fr: ['Je suis Lumi, ton petit compagnon flottant ! Discute avec moi quand tu veux, ou dis « j’ai fait 1 heure de sport » et je le rangerai pour toi.']
  },
  cheer_up: {
    en: [
      "You are doing so much better than you think, friend! Even tiny steps count, and Lumi is cheering for you!",
      "Remember how far you've already come! Lumi thinks you're wonderful — one cozy step at a time."
    ],
    ru: [
      'У тебя всё получается гораздо лучше, чем тебе кажется! Даже маленькие шаги важны, и Луми болеет за тебя!'
    ],
    kk: ['Сен өзің ойлағаннан әлдеқайда жақсы келе жатырсың! Луми саған сенеді!'],
    nl: ['Je doet het veel beter dan je denkt! Zelfs kleine stapjes tellen, en Lumi moedigt je aan!'],
    es: ['¡Lo estás haciendo mucho mejor de lo que crees! Cada pasito cuenta y Lumi te anima mucho.'],
    de: ['Du machst das viel besser, als du denkst! Jeder kleine Schritt zählt und Lumi feuert dich an!'],
    fr: ['Tu t’en sors bien mieux que tu ne le penses ! Chaque petit pas compte et Lumi t’encourage !']
  },
  thanks: {
    en: [
      "Aww, you're so welcome! Lumi loves helping you.",
      "Anytime, friend! You're making Lumi smile so big!"
    ],
    ru: [
      'Пожалуйста! Луми всегда рада помочь тебе!',
      'Не за что, друг! Ты заставляешь Луми улыбаться!'
    ],
    kk: ['Оқасы жоқ, досым! Луми саған көмектескенді жақсы көреді!'],
    nl: ['Graag gedaan! Lumi helpt je supergraag!'],
    es: ['¡De nada, amigo! ¡A Lumi le encanta ayudarte!'],
    de: ['Sehr gerne! Lumi hilft dir immer mit Freude!'],
    fr: ['Avec plaisir ! Lumi adore t’aider !']
  },
  greeting: {
    en: [
      "Hey there! Lumi is so happy to see you — how's your day going?",
      "Hi friend! Lumi is glowing and ready whenever you want to chat or log your day."
    ],
    ru: [
      'Привет, друг! Луми так рада тебя видеть! Как твой день?',
      'Приветик! Луми тут и готова поболтать или записать твои дела.'
    ],
    kk: ['Сәлем, досым! Луми сені көргеніне өте қуанышты! Күнің қалай өтіп жатыр?'],
    nl: ['Hoi! Lumi is zo blij je te zien — hoe is je dag?'],
    es: ['¡Hola! ¡Lumi está feliz de verte! ¿Cómo va tu día?'],
    de: ['Hallo! Lumi freut sich so, dich zu sehen — wie läuft dein Tag?'],
    fr: ['Coucou ! Lumi est ravie de te voir — comment se passe ta journée ?']
  },
  goodnight: {
    en: ["Sweet dreams, friend! Lumi will keep your day tucked safe and sound."],
    ru: ['Спокойной ночи, друг! Луми бережно сохранит всё за сегодня.'],
    kk: ['Қайырлы түн, досым! Тәтті түс көр!'],
    nl: ['Welterusten! Lumi bewaart alles veilig voor morgen.'],
    es: ['¡Dulces sueños! Lumi cuidará todo tu día.'],
    de: ['Gute Nacht! Lumi passt gut auf deinen Tag auf.'],
    fr: ['Bonne nuit ! Lumi garde ta journée bien au chaud.']
  },
  casual_chat: {
    en: [
      "Aww, I love chatting with you! Tell me more — or say 'I did ...' anytime you want me to log something.",
      "Lumi is right here listening! That sounds interesting — what else is on your mind?",
      "Hehe, I hear you, friend! If you ever want me to save a task, just say 'I did ...' and I'll tuck it right in."
    ],
    ru: [
      'Мне так нравится с тобой болтать! Расскажи ещё — или скажи «я сделал...», если хочешь что-то записать.',
      'Луми внимательно слушает! Интересно — о чём ещё думаешь?'
    ],
    kk: ['Сенімен сөйлескен өте қызық! Тағы не бар? Бірдеңе жазғың келсе «мен ... жасадым» десең жеткілікті.'],
    nl: ['Ik vind het zo gezellig om met je te kletsen! Wil je iets loggen, zeg dan gewoon "ik heb ... gedaan".'],
    es: ['¡Me encanta charlar contigo! Cuéntame más, o dime "hice..." cuando quieras guardar una actividad.'],
    de: ['Ich plaudere so gern mit dir! Erzähl ruhig mehr — oder sag „ich habe ... gemacht“, wenn ich etwas eintragen soll.'],
    fr: ['J’adore discuter avec toi ! Raconte-moi encore, ou dis « j’ai fait... » quand tu veux noter une activité.']
  }
};

function pickReply(bucket, lang, seed = 0) {
  const byLang = REPLIES[bucket]?.[lang] || REPLIES[bucket]?.en || ['Lumi is right here!'];
  return byLang[Math.abs(seed) % byLang.length];
}

function buildDailySummaryReply(lang, areas, existingTodayEntries) {
  const areaMap = new Map(areas.map(a => [a.id, a.name]));
  if (!existingTodayEntries.length) {
    if (lang === 'ru') return 'Пока за сегодня ничего не записано — расскажи Луми, чем ты занимался!';
    if (lang === 'kk') return 'Бүгінге әлі ештеңе жазылмаған — Лумиге не істегеніңді айтып бер!';
    if (lang === 'nl') return 'Je hebt vandaag nog niets gelogd — vertel Lumi maar wat je hebt gedaan!';
    if (lang === 'es') return 'Aún no has registrado nada hoy — ¡cuéntale a Lumi qué hiciste!';
    if (lang === 'de') return 'Heute ist noch nichts eingetragen — erzähl Lumi einfach, was du gemacht hast!';
    if (lang === 'fr') return "Tu n'as encore rien noté aujourd'hui — raconte à Lumi ce que tu as fait !";
    return "You haven't logged anything yet today — tell Lumi 'I did ...' whenever you want to log something!";
  }

  const totalMin = existingTodayEntries.reduce((s, e) => s + (Number(e.min) || 0), 0);
  const items = existingTodayEntries.slice(0, 4).map(e => {
    const label = areaMap.get(e.areaId) || e.text;
    return e.min ? `${label} (${formatMinShort(e.min)})` : label;
  }).join(', ');

  if (lang === 'ru') {
    return `Сегодня ты уже записал ${existingTodayEntries.length}: ${items}${totalMin ? ` — всего ${formatMinShort(totalMin)}` : ''}. Луми гордится тобой!`;
  }
  if (lang === 'nl') {
    return `Vandaag heb je al gelogd: ${items}${totalMin ? ` (${formatMinShort(totalMin)} totaal)` : ''}. Lumi is trots op je!`;
  }
  return `So far today you logged ${items}${totalMin ? ` — ${formatMinShort(totalMin)} total` : ''}. Lumi is so proud of you!`;
}

/**
 * Determines whether a spoken/typed message actually contains a task/activity
 * to log, update, or delete — versus pure chat, compliments, emotions, or questions.
 */
export function hasTaskIntent(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return false;
  if (SUMMARY_QUERY_RE.test(stripped) && extractDuration(stripped) == null) return false;
  if (FEELING_EXCLUSION_RE.test(stripped) && extractDuration(stripped) == null) return false;

  // 1. Explicit duration or body weight is a strong task/update signal
  if (extractDuration(stripped) != null || extractWeight(stripped) != null) return true;

  // 2. Explicit completed-activity / task phrasing ("I did ...", "they did ...", "went to gym", "log ...")
  if (TASK_ACTION_RE.test(stripped)) return true;

  // 3. Follow-up retraction/correction referring to an existing entry logged today
  if (existingTodayEntries.length && (NEGATION_RE.test(stripped) || DELETE_INTENT_RE.test(stripped) || CORRECTION_ANY_RE.test(stripped))) {
    const areaHit = matchArea(stripped, areas);
    if (areaHit.areaId || existingTodayEntries.some(e => tokenize(e.text).some(w => !STOP_WORDS.has(w) && tokenize(stripped).includes(w)))) {
      return true;
    }
  }

  // 4. Direct match against one of the user's custom Focus Areas (not just chatting about Lumi)
  const areaHit = matchArea(stripped, areas);
  if (areaHit.score >= 3 && !COMPLIMENT_RE.test(stripped) && !HOW_ARE_YOU_RE.test(stripped) && !IDENTITY_HELP_RE.test(stripped)) {
    return true;
  }

  return false;
}

/**
 * Removes pure conversational/compliment clauses from a mixed message
 * (e.g., "You are so cute Lumi! I did fitness for 1 hour" -> "I did fitness for 1 hour")
 * so compliments never leak into Other / Inbox alongside real tasks.
 */
export function extractTaskPortion(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return '';
  const clauses = splitClauses(stripped);
  if (clauses.length <= 1) return stripped;

  const kept = clauses.filter((c) => {
    const isPureChat =
      CALL_LUMI_ONLY_RE.test(c) ||
      (COMPLIMENT_RE.test(c) && !hasTaskIntent(c, areas, existingTodayEntries)) ||
      (HOW_ARE_YOU_RE.test(c) && !hasTaskIntent(c, areas, existingTodayEntries)) ||
      (THANKS_RE.test(c) && !hasTaskIntent(c, areas, existingTodayEntries)) ||
      (GREETING_RE.test(c) && !hasTaskIntent(c, areas, existingTodayEntries));
    return !isPureChat;
  });

  return kept.length ? kept.join(', ') : stripped;
}

/**
 * Detects playful companion interactions, emotions, questions, and casual chat.
 * Companion-first: ONLY lets real tasks (hasTaskIntent) create tracker operations;
 * pure words, compliments, feelings, and questions get warm emotional Lumi replies!
 */
export function detectCompanionIntent(transcript, areas = [], existingTodayEntries = []) {
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return null;

  const lang = detectLanguage(stripped);
  const seed = stripped.length + existingTodayEntries.length;
  const isTask = hasTaskIntent(stripped, areas, existingTodayEntries);

  // 1. Asking for today's summary ("what did I do today?")
  if (SUMMARY_QUERY_RE.test(stripped) && extractDuration(stripped) == null) {
    return {
      isCompanionOnly: true,
      mood: 'chat',
      lang,
      reply: buildDailySummaryReply(lang, areas, existingTodayEntries)
    };
  }

  // 2. Playfully calling Lumi's name ("Lumi Lumi!", "My Lumi!")
  if (CALL_LUMI_ONLY_RE.test(stripped)) {
    return {
      isCompanionOnly: true,
      mood: 'blush',
      lang,
      reply: pickReply('call_lumi', lang, seed)
    };
  }

  // 3. Compliments & affection -> Casper rosy pink/red blush & happy twirl!
  if (COMPLIMENT_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'blush',
      lang,
      reply: pickReply('blush_compliment', lang, seed)
    };
  }

  // 4. Playful excitement, laughter, dancing/spinning -> sunny joyful twirl!
  if (PLAYFUL_JOY_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'joy',
      lang,
      reply: pickReply('playful_joy', lang, seed)
    };
  }

  // 5. Tired, sad, stressed, hard day -> soothing lavender-blue comfort!
  if (COMFORT_FEELING_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'comfort',
      lang,
      reply: pickReply('comfort_empathy', lang, seed)
    };
  }

  // 6. "How are you Lumi?"
  if (HOW_ARE_YOU_RE.test(stripped)) {
    return {
      isCompanionOnly: !isTask,
      mood: 'chat',
      lang,
      reply: pickReply('how_are_you', lang, seed)
    };
  }

  // 7. Identity / "Who are you?" / "What can you do?"
  if (IDENTITY_HELP_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'chat',
      lang,
      reply: pickReply('identity_help', lang, seed)
    };
  }

  // 8. Cheer me up / motivation
  if (CHEER_ME_UP_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'joy',
      lang,
      reply: pickReply('cheer_up', lang, seed)
    };
  }

  // 9. Thanks -> shy blush!
  if (THANKS_RE.test(stripped) && !isTask) {
    return {
      isCompanionOnly: true,
      mood: 'blush',
      lang,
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
      reply: pickReply('casual_chat', lang, seed)
    };
  }

  return null;
}

/**
 * Builds an upgraded AI companion prompt so Claude acts as a true multilingual AI assistant:
 * understands conversation, emotions, compliments, questions, AND strictly distinguishes
 * real tasks/activities from casual words.
 */
export function buildCompanionAiPrompt(transcript, areas = [], existingTodayEntries = []) {
  const areasList = areas.length
    ? areas.map(a => `- id: "${a.id}", name: "${a.name}"${a.description ? `, hints: "${a.description}"` : ''}${a.tracksWeight ? ' (tracks body weight kg)' : ''}`).join('\n')
    : '(No focus areas created yet. Put any real logged activities in "__inbox__" with a helpful suggestedAreaName.)';

  const existingList = existingTodayEntries.length
    ? existingTodayEntries.map(e => {
        const areaName = areas.find(a => a.id === e.areaId)?.name || 'Other / Inbox';
        return `- id: "${e.id}", areaId: "${e.areaId}" (${areaName}), text: "${e.text}", min: ${e.min ?? 'null'}, kg: ${e.kg ?? 'null'}`;
      }).join('\n')
    : '(None logged yet today.)';

  return `You are Lumi, a sweet, playful, emotionally expressive Casper-inspired friendly white ghost companion and personal AI assistant.
You understand EVERY language and always reply naturally in the exact same language as the user.

USER'S CUSTOM FOCUS AREAS:
${areasList}

ENTRIES ALREADY LOGGED TODAY:
${existingList}

Return ONLY a single valid JSON object (no markdown fences, no extra text) with these exact keys:
{
  "reply": "Warm, natural, emotionally fitting 1-2 sentence reply from Lumi in the user's language (suitable to speak aloud).",
  "mood": "blush" | "joy" | "comfort" | "chat" | "happy",
  "lang": "2-letter ISO language code of the user's message, e.g. en, ru, kk, nl, es, de, fr",
  "operations": [ ...tracker operations ONLY for real completed tasks/activities or updates/deletes, otherwise []... ]
}

EMOTION RULES:
- "blush": compliments, praise, affection ("my Lumi is cute", "Lumi Lumi!", "love you", sweet thanks) -> Lumi turns rosy pink/red and twirls shyly!
- "joy": excitement, laughter, happy news, playful requests ("haha", "yay", "do a spin") -> Lumi glows sunny gold and spins happily!
- "comfort": user feels tired, sad, stressed, sick, lonely, or had a tough day -> Lumi glows soft soothing lavender and comforts them gently!
- "chat": greetings, "how are you", general conversation, questions, advice, daily summary.
- "happy": confirming logged or updated tasks (Lumi flies up joyfully!).

STRICT TASK VS CHAT RULE:
- ONLY add items to "operations" when the user actually reports a completed activity/task (e.g., "I did ...", "we did ...", "they did ...", workout/study/work with or without duration) OR corrects/updates/deletes an existing logged entry.
- For pure conversation, feelings ("I'm tired"), compliments ("my Lumi is cute"), questions ("how are you?"), jokes, or casual thoughts, ALWAYS return "operations": [] so nothing is falsely added to Tasks or Other / Inbox!
- Each item in "operations" must have keys:
  "action": "add" | "update" | "delete",
  "targetId": existing entry id string (for "update"/"delete") or null,
  "areaId": matching focus area id or "${INBOX_ID}",
  "suggestedAreaName": short 1-3 word suggested area name ONLY when areaId is "${INBOX_ID}" else null,
  "text": concise clean activity summary in the user's language (no retracted durations or filler),
  "min": integer minutes or null,
  "kg": body weight number or null,
  "note": short update note or null.
- Resolve mid-sentence and follow-up self-corrections by updating the existing entry instead of duplicating.

USER MESSAGE:
${transcript}`;
}

export function parseAiCompanionResponse(rawText, areas = [], existingTodayEntries = []) {
  const cleaned = String(rawText || '').replace(/```json|```/gi, '').trim();
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');

  if (objStart >= 0 && objEnd > objStart && (arrStart < 0 || objStart < arrStart)) {
    const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
    const opsRaw = Array.isArray(parsed.operations) ? parsed.operations : [];
    const operations = opsRaw.length
      ? parseAiOperations(JSON.stringify(opsRaw), areas, existingTodayEntries)
      : [];
    const mood = ['blush', 'joy', 'comfort', 'happy', 'chat'].includes(parsed.mood)
      ? parsed.mood
      : (operations.length ? 'happy' : 'chat');
    return {
      reply: parsed.reply ? String(parsed.reply).trim() : null,
      mood,
      lang: typeof parsed.lang === 'string' ? parsed.lang.slice(0, 5).toLowerCase() : detectLanguage(parsed.reply || ''),
      operations
    };
  }

  const operations = parseAiOperations(cleaned, areas, existingTodayEntries);
  return { reply: null, mood: 'happy', lang: 'en', operations };
}

export async function askLumiWithAI(transcript, areas, existingTodayEntries, apiKey, fetchImpl = fetch) {
  if (!apiKey) return null;
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return { reply: null, mood: 'chat', lang: 'en', operations: [] };

  const prompt = buildCompanionAiPrompt(stripped, areas, existingTodayEntries);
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
  return parseAiCompanionResponse(rawText, areas, existingTodayEntries);
}

export const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];

/**
 * Calls Google's free-tier Gemini API directly from the browser using the user's Gemini API key.
 * Automatically falls back to gemini-2.0-flash if gemini-2.5-flash returns 404/unsupported.
 */
export async function askLumiWithGemini(transcript, areas, existingTodayEntries, apiKey, fetchImpl = fetch) {
  if (!apiKey) return null;
  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) return { reply: null, mood: 'chat', lang: 'en', operations: [] };

  const prompt = buildCompanionAiPrompt(stripped, areas, existingTodayEntries);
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
      return parseAiCompanionResponse(rawText, areas, existingTodayEntries);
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



