import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INBOX_ID,
  DEFAULT_GEMINI_MODELS,
  stripTriggerWord,
  extractDuration,
  extractNumericMetric,
  extractTemporalDate,
  extractRemindersLocal,
  inferEnergyLevel,
  suggestAreasFromTranscript,
  parseTranscriptLocal,
  buildAiPrompt,
  buildCompanionAiPrompt,
  parseAiOperations,
  detectLanguage,
  detectCompanionIntent,
  hasTaskIntent,
  extractTaskPortion,
  parseAiCompanionResponse,
  askLumiWithGemini
} from '../parser.js';
import {
  STORAGE_KEYS as AI_STORAGE_KEYS,
  resolveActiveProvider,
  getProviderDisplayInfo,
  askLumiUnified
} from '../ai-client.js';
import { STORAGE_KEY } from '../state-schema.js';

const USER_AREAS = [
  { id: 'area_fit', name: 'Fitness', description: 'workout, gym, run, walk, yoga', tracksWeight: true },
  { id: 'area_study', name: 'Study', description: 'courses, homework, reading notes', tracksWeight: false },
  { id: 'area_work', name: 'Work', description: 'meetings, emails, project', tracksWeight: false },
  { id: 'area_personal', name: 'Personal', description: 'family, friends, chores', tracksWeight: false }
];

test('stripTriggerWord removes trailing "sorted" variants without breaking mid-sentence usage', () => {
  assert.deepEqual(
    stripTriggerWord('I did fitness for 1 hour sorted'),
    { triggered: true, text: 'I did fitness for 1 hour' }
  );
  assert.deepEqual(
    stripTriggerWord('I did fitness for 1 hour, all sorted!'),
    { triggered: true, text: 'I did fitness for 1 hour' }
  );
  assert.deepEqual(
    stripTriggerWord('I sorted my emails for 30 minutes'),
    { triggered: false, text: 'I sorted my emails for 30 minutes' }
  );
  assert.deepEqual(
    stripTriggerWord('I sorted my emails for 30 minutes sorted.'),
    { triggered: true, text: 'I sorted my emails for 30 minutes' }
  );
});

test('extractDuration parses spoken words, digits, compound durations, and Russian phrases', () => {
  assert.equal(extractDuration('one hour'), 60);
  assert.equal(extractDuration('two hours'), 120);
  assert.equal(extractDuration('forty-five minutes'), 45);
  assert.equal(extractDuration('half an hour'), 30);
  assert.equal(extractDuration('an hour and a half'), 90);
  assert.equal(extractDuration('1 hour and 30 minutes'), 90);
  assert.equal(extractDuration('two hours and fifteen minutes'), 135);
  assert.equal(extractDuration('2.5 hours'), 150);
  assert.equal(extractDuration('полтора часа'), 90);
  assert.equal(extractDuration('полчаса'), 30);
  assert.equal(extractDuration('2 часа'), 120);
});

test('mid-sentence self-correction: exact user example resolves to a single 2h Fitness entry', () => {
  const ops = parseTranscriptLocal(
    "I did fitness for one hour... oh sorry, I didn't do one hour, it was two hours sorted",
    USER_AREAS,
    []
  );
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'add');
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 120);
  assert.doesNotMatch(ops[0].text, /one hour|sorry/i);
});

test('multi-activity transcript splits cleanly without splitting compound durations', () => {
  const ops = parseTranscriptLocal(
    'I did gym for 1 hour and 30 minutes, studied Spanish for forty-five minutes, and had a work meeting for 30 min sorted',
    USER_AREAS,
    []
  );
  assert.equal(ops.length, 3);
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 90);
  assert.equal(ops[1].areaId, 'area_study');
  assert.equal(ops[1].min, 45);
  assert.equal(ops[2].areaId, 'area_work');
  assert.equal(ops[2].min, 30);
});

test('comma-separated short keywords in area descriptions still match (gym, run, walk)', () => {
  const ops = parseTranscriptLocal('Went for a quick run for 25 minutes', USER_AREAS, []);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 25);
});

test('follow-up self-correction updates existing logged entry instead of duplicating', () => {
  const existingToday = [
    { id: 'ent_1', areaId: 'area_fit', text: 'Fitness', min: 60, kg: null },
    { id: 'ent_2', areaId: 'area_study', text: 'Studied AI', min: 45, kg: null }
  ];

  // Follow-up mentioning area + negated time
  const ops1 = parseTranscriptLocal(
    "Oh sorry, I didn't do one hour of fitness, it was two hours sorted",
    USER_AREAS,
    existingToday
  );
  assert.equal(ops1.length, 1);
  assert.equal(ops1[0].action, 'update');
  assert.equal(ops1[0].targetId, 'ent_1');
  assert.equal(ops1[0].areaId, 'area_fit');
  assert.equal(ops1[0].min, 120);

  // Follow-up referencing only the negated duration ("didn't do one hour, it was two hours")
  const ops2 = parseTranscriptLocal(
    "Sorry, I didn't do one hour, it was two hours",
    USER_AREAS,
    existingToday
  );
  assert.equal(ops2.length, 1);
  assert.equal(ops2[0].action, 'update');
  assert.equal(ops2[0].targetId, 'ent_1');
  assert.equal(ops2[0].min, 120);

  // Follow-up inline "from X to Y"
  const ops3 = parseTranscriptLocal(
    'Change fitness from 1 hour to 90 minutes',
    USER_AREAS,
    existingToday
  );
  assert.equal(ops3.length, 1);
  assert.equal(ops3[0].action, 'update');
  assert.equal(ops3[0].targetId, 'ent_1');
  assert.equal(ops3[0].min, 90);
});

test('follow-up retraction deletes existing logged entry', () => {
  const existingToday = [
    { id: 'ent_1', areaId: 'area_fit', text: 'Fitness', min: 60, kg: null }
  ];
  const ops = parseTranscriptLocal("Actually I didn't do fitness today", USER_AREAS, existingToday);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'delete');
  assert.equal(ops[0].targetId, 'ent_1');
});

test('uncategorized activity lands in Other / Inbox with suggested focus area name', () => {
  const ops = parseTranscriptLocal('I practised guitar for 40 minutes sorted', USER_AREAS, []);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'add');
  assert.equal(ops[0].areaId, INBOX_ID);
  assert.equal(ops[0].min, 40);
  assert.equal(ops[0].suggestedAreaName, 'Guitar');
});

test('completely empty focus areas sends spoken items cleanly to Inbox', () => {
  const ops = parseTranscriptLocal('I did yoga for 30 minutes and read a book for 20 minutes', [], []);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].areaId, INBOX_ID);
  assert.equal(ops[0].min, 30);
  assert.equal(ops[1].areaId, INBOX_ID);
  assert.equal(ops[1].min, 20);
});

test('AI prompt includes custom focus areas and existing entries, and parseAiOperations validates output', () => {
  const existing = [{ id: 'ent_1', areaId: 'area_fit', text: 'Fitness', min: 60, kg: null }];
  const prompt = buildAiPrompt('oh sorry fitness was 2 hours and guitar 30 min', USER_AREAS, existing);
  assert.match(prompt, /area_fit/);
  assert.match(prompt, /ent_1/);
  assert.match(prompt, /__inbox__/);

  const rawAiResponse = '```json\n[{"action":"update","targetId":"ent_1","areaId":"area_fit","suggestedAreaName":null,"text":"Fitness","min":120,"kg":null,"note":"Updated 1h to 2h"},{"action":"add","targetId":null,"areaId":"__inbox__","suggestedAreaName":"Guitar","text":"Practised guitar","min":30,"kg":null,"note":null}]\n```';
  const parsed = parseAiOperations(rawAiResponse, USER_AREAS, existing);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].action, 'update');
  assert.equal(parsed[0].targetId, 'ent_1');
  assert.equal(parsed[0].min, 120);
  assert.equal(parsed[1].action, 'add');
  assert.equal(parsed[1].areaId, INBOX_ID);
  assert.equal(parsed[1].suggestedAreaName, 'Guitar');
});

test('mid-sentence category switch and Russian self-correction both resolve cleanly', () => {
  const ops1 = parseTranscriptLocal('I did work for 1 hour, actually no, that was study', USER_AREAS, []);
  assert.equal(ops1.length, 1);
  assert.equal(ops1[0].areaId, 'area_study');
  assert.equal(ops1[0].min, 60);

  const ops2 = parseTranscriptLocal('Занимался фитнесом 1 час, нет, 2 часа', USER_AREAS, []);
  assert.equal(ops2.length, 1);
  assert.equal(ops2[0].areaId, 'area_fit');
  assert.equal(ops2[0].min, 120);
});

test('detectLanguage identifies English, Russian, Kazakh, Dutch, Spanish, German, and French', () => {
  assert.equal(detectLanguage('How are you Lumi?'), 'en');
  assert.equal(detectLanguage('Привет Луми, как дела?'), 'ru');
  assert.equal(detectLanguage('Сәлем Луми, қалайсың?'), 'kk');
  assert.equal(detectLanguage('Hoi Lumi, je bent zo lief!'), 'nl');
  assert.equal(detectLanguage('Hola Lumi, gracias!'), 'es');
  assert.equal(detectLanguage('Hallo Lumi, du bist süß!'), 'de');
  assert.equal(detectLanguage('Bonjour Lumi, merci!'), 'fr');
});

test('detectCompanionIntent triggers blush on compliments and calling Lumi, and chats warmly in user language', () => {
  const blush1 = detectCompanionIntent('Lumi you are so cute and kind!', USER_AREAS, []);
  assert.equal(blush1.isCompanionOnly, true);
  assert.equal(blush1.mood, 'blush');
  assert.equal(blush1.lang, 'en');

  const call = detectCompanionIntent('Lumi Lumi!', USER_AREAS, []);
  assert.equal(call.isCompanionOnly, true);
  assert.equal(call.mood, 'blush');

  const howRu = detectCompanionIntent('Луми, как дела?', USER_AREAS, []);
  assert.equal(howRu.isCompanionOnly, true);
  assert.equal(howRu.mood, 'chat');
  assert.equal(howRu.lang, 'ru');

  const mixed = detectCompanionIntent('You are so sweet Lumi, I did fitness for 1 hour', USER_AREAS, []);
  assert.equal(mixed.isCompanionOnly, false);
  assert.equal(mixed.mood, 'blush');

  const pureTask = detectCompanionIntent('I did fitness for 1 hour', USER_AREAS, []);
  assert.equal(pureTask, null);
});

test('detectCompanionIntent answers daily progress queries using real logged entries', () => {
  const existing = [{ id: 'ent_1', areaId: 'area_fit', text: 'Fitness', min: 120, kg: null }];
  const summary = detectCompanionIntent('What did I do today?', USER_AREAS, existing);
  assert.equal(summary.isCompanionOnly, true);
  assert.equal(summary.mood, 'chat');
  assert.match(summary.reply, /Fitness/);
  assert.match(summary.reply, /2h/);
});

test('parseAiCompanionResponse parses companion reply, blush mood, language, and operations', () => {
  const raw = JSON.stringify({
    reply: 'Aww, thank you! I saved your workout too!',
    mood: 'blush',
    lang: 'en',
    operations: [{ action: 'add', targetId: null, areaId: 'area_fit', suggestedAreaName: null, text: 'Fitness', min: 60, kg: null, note: null }]
  });
  const parsed = parseAiCompanionResponse(raw, USER_AREAS, []);
  assert.equal(parsed.mood, 'blush');
  assert.equal(parsed.lang, 'en');
  assert.match(parsed.reply, /thank you/i);
  assert.equal(parsed.operations.length, 1);
  assert.equal(parsed.operations[0].min, 60);
});

test('hasTaskIntent only flags real activities/tasks and keeps feelings, compliments, and casual chat out of tasks', () => {
  assert.equal(hasTaskIntent('I did fitness for 1 hour', USER_AREAS, []), true);
  assert.equal(hasTaskIntent('They did cleaning for 30 minutes', USER_AREAS, []), true);
  assert.equal(hasTaskIntent('We did pottery today', USER_AREAS, []), true);

  assert.equal(hasTaskIntent('My Lumi is cute', USER_AREAS, []), false);
  assert.equal(hasTaskIntent("I'm really tired today", USER_AREAS, []), false);
  assert.equal(hasTaskIntent('What a lovely rainy evening', USER_AREAS, []), false);
  assert.equal(hasTaskIntent('Haha do a spin!', USER_AREAS, []), false);
});

test('detectCompanionIntent returns joy, comfort, blush, and casual chat without falsely adding tasks', () => {
  const myLumi = detectCompanionIntent('My Lumi is cute', USER_AREAS, []);
  assert.equal(myLumi.isCompanionOnly, true);
  assert.equal(myLumi.mood, 'blush');

  const tired = detectCompanionIntent("I'm really tired today", USER_AREAS, []);
  assert.equal(tired.isCompanionOnly, true);
  assert.equal(tired.mood, 'comfort');

  const playful = detectCompanionIntent('Haha do a spin Lumi!', USER_AREAS, []);
  assert.equal(playful.isCompanionOnly, true);
  assert.equal(playful.mood, 'joy');

  const casual = detectCompanionIntent('What a lovely rainy evening', USER_AREAS, []);
  assert.equal(casual.isCompanionOnly, true);
  assert.equal(casual.mood, 'chat');
});

test('extractTaskPortion strips pure compliment clauses so mixed messages do not leak into Inbox', () => {
  const cleaned = extractTaskPortion('You are so cute Lumi, I did fitness for 1 hour', USER_AREAS, []);
  const ops = parseTranscriptLocal(cleaned, USER_AREAS, []);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 60);
});

test('affectionate pet names and greetings trigger warm companion replies and never log tasks', () => {
  for (const phrase of ['Lumi, my pie', 'Hi Lumi', 'Good morning', "You're so cute", 'Thank you Lumi']) {
    const intent = detectCompanionIntent(phrase, USER_AREAS, []);
    assert.ok(intent, `Expected companion intent for: ${phrase}`);
    assert.equal(intent.isCompanionOnly, true, `Expected companion-only for: ${phrase}`);
    assert.ok(intent.reply.length > 0);
  }

  const pie = detectCompanionIntent('Lumi, my pie', USER_AREAS, []);
  assert.equal(pie.mood, 'blush');

  const thanks = detectCompanionIntent('Thank you Lumi', USER_AREAS, []);
  assert.equal(thanks.mood, 'blush');
});

test('mixed affectionate + task input ("Lumi, my pie, I did fitness for 1 hour") blushes and logs only Fitness', () => {
  const phrase = 'Lumi, my pie, I did fitness for 1 hour';
  const intent = detectCompanionIntent(phrase, USER_AREAS, []);
  assert.ok(intent);
  assert.equal(intent.isCompanionOnly, false);
  assert.equal(intent.mood, 'blush');

  const taskOnly = extractTaskPortion(phrase, USER_AREAS, []);
  const ops = parseTranscriptLocal(taskOnly, USER_AREAS, []);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'add');
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 60);
});

test('fuzzy matching catches misheard speech words like "fitnes", "workot", and "stady"', () => {
  const ops1 = parseTranscriptLocal('I did fitnes for 45 minutes', USER_AREAS, []);
  assert.equal(ops1.length, 1);
  assert.equal(ops1[0].areaId, 'area_fit');
  assert.equal(ops1[0].min, 45);

  const ops2 = parseTranscriptLocal('I did workot for 30 minutes', USER_AREAS, []);
  assert.equal(ops2.length, 1);
  assert.equal(ops2[0].areaId, 'area_fit');
  assert.equal(ops2[0].min, 30);

  const ops3 = parseTranscriptLocal('I did stady for 1 hour', USER_AREAS, []);
  assert.equal(ops3.length, 1);
  assert.equal(ops3[0].areaId, 'area_study');
  assert.equal(ops3[0].min, 60);
});

test('"not 1 hour, 2 hours" and "actually / I mean" corrections update cleanly without duplicating', () => {
  // Mid-sentence "not 1 hour, 2 hours"
  const inlineOps = parseTranscriptLocal('I did fitness for 1 hour, not 1 hour, 2 hours', USER_AREAS, []);
  assert.equal(inlineOps.length, 1);
  assert.equal(inlineOps[0].action, 'add');
  assert.equal(inlineOps[0].areaId, 'area_fit');
  assert.equal(inlineOps[0].min, 120);

  // Follow-up "actually not 1 hour, 2 hours" updates existing 60m entry
  const existing = [{ id: 'ent_fit_1', areaId: 'area_fit', text: 'Fitness', min: 60, kg: null }];
  const followUp1 = parseTranscriptLocal('Actually not 1 hour, 2 hours', USER_AREAS, existing);
  assert.equal(followUp1.length, 1);
  assert.equal(followUp1[0].action, 'update');
  assert.equal(followUp1[0].targetId, 'ent_fit_1');
  assert.equal(followUp1[0].min, 120);

  // Follow-up "I mean 90 minutes" updates existing entry
  const followUp2 = parseTranscriptLocal('Oh sorry, I mean 90 minutes of fitnes', USER_AREAS, existing);
  assert.equal(followUp2.length, 1);
  assert.equal(followUp2[0].action, 'update');
  assert.equal(followUp2[0].targetId, 'ent_fit_1');
  assert.equal(followUp2[0].min, 90);
});

test('askLumiWithGemini parses structured JSON and falls back cleanly on 404 model unavailability', async () => {
  const calledUrls = [];
  const mockFetch = async (url) => {
    calledUrls.push(url);
    if (url.includes(DEFAULT_GEMINI_MODELS[0])) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'Model not found' } })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                reply: "Aww, you're making me glow! Logged 1h of Fitness too!",
                mood: 'blush',
                lang: 'en',
                energy: 'high',
                operations: [{
                  action: 'add',
                  targetId: null,
                  areaId: 'area_fit',
                  date: '2026-12-28',
                  suggestedAreaName: null,
                  text: 'Fitness',
                  min: 60,
                  metricValue: 60,
                  metricUnit: 'min',
                  kg: null,
                  note: null
                }]
              })
            }]
          }
        }]
      })
    };
  };

  const result = await askLumiWithGemini('Lumi, my pie, I did fitness for 1 hour', USER_AREAS, [], 'AIza-test-key', mockFetch);
  assert.equal(calledUrls.length, 2);
  assert.ok(calledUrls[0].includes(DEFAULT_GEMINI_MODELS[0]));
  assert.ok(calledUrls[1].includes(DEFAULT_GEMINI_MODELS[1]));
  assert.equal(result.mood, 'blush');
  assert.equal(result.lang, 'en');
  assert.equal(result.energy, 'high');
  assert.equal(result.operations.length, 1);
  assert.equal(result.operations[0].areaId, 'area_fit');
  assert.equal(result.operations[0].min, 60);
});

test('generic numeric tracking extracts kg, min, km, g, pages, glasses, and custom units from natural speech', () => {
  const metricAreas = [
    { id: 'a_gym', name: 'Gym', description: 'workout, fitness', metric: { enabled: true, unit: 'min', mode: 'sum', target: 45 } },
    { id: 'a_weight', name: 'Weight', description: 'body weight, weigh', metric: { enabled: true, unit: 'kg', mode: 'latest', target: null } },
    { id: 'a_read', name: 'Reading', description: 'book, novel', metric: { enabled: true, unit: 'pages', mode: 'sum', target: 20 } },
    { id: 'a_water', name: 'Water', description: 'hydration, drink', metric: { enabled: true, unit: 'glasses', mode: 'sum', target: 8 } },
    { id: 'a_run', name: 'Running', description: 'run, jog', metric: { enabled: true, unit: 'km', mode: 'sum', target: 5 } },
    { id: 'a_pushups', name: 'Strength', description: 'pushups', metric: { enabled: true, unit: 'reps', mode: 'sum', target: 50 } }
  ];

  const gymOps = parseTranscriptLocal('45 minutes at the gym', metricAreas, []);
  assert.equal(gymOps.length, 1);
  assert.equal(gymOps[0].areaId, 'a_gym');
  assert.equal(gymOps[0].min, 45);
  assert.equal(gymOps[0].metricValue, 45);
  assert.equal(gymOps[0].metricUnit, 'min');

  const weightOps = parseTranscriptLocal('Weighed 68.4 kg this morning', metricAreas, []);
  assert.equal(weightOps.length, 1);
  assert.equal(weightOps[0].areaId, 'a_weight');
  assert.equal(weightOps[0].metricValue, 68.4);
  assert.equal(weightOps[0].metricUnit, 'kg');
  assert.equal(weightOps[0].kg, 68.4);

  const readOps = parseTranscriptLocal('Read 20 pages before bed', metricAreas, []);
  assert.equal(readOps.length, 1);
  assert.equal(readOps[0].areaId, 'a_read');
  assert.equal(readOps[0].metricValue, 20);
  assert.equal(readOps[0].metricUnit, 'pages');

  const waterOps = parseTranscriptLocal('Drank six glasses of water', metricAreas, []);
  assert.equal(waterOps.length, 1);
  assert.equal(waterOps[0].areaId, 'a_water');
  assert.equal(waterOps[0].metricValue, 6);
  assert.equal(waterOps[0].metricUnit, 'glasses');

  const runOps = parseTranscriptLocal('Ran 5.2 km in the park', metricAreas, []);
  assert.equal(runOps.length, 1);
  assert.equal(runOps[0].areaId, 'a_run');
  assert.equal(runOps[0].metricValue, 5.2);
  assert.equal(runOps[0].metricUnit, 'km');

  const customMetric = extractNumericMetric('Did 35 reps of pushups', metricAreas);
  assert.deepEqual(customMetric, { value: 35, unit: 'reps', raw: '35 reps' });
});

test('temporal speech parsing routes yesterday, last night, and N days ago to exact calendar dates', () => {
  const opts = { todayDate: '2026-12-28', activeDate: '2026-12-28' };

  const ops1 = parseTranscriptLocal('Yesterday I forgot to log my workout for 40 minutes', USER_AREAS, [], opts);
  assert.equal(ops1.length, 1);
  assert.equal(ops1[0].areaId, 'area_fit');
  assert.equal(ops1[0].date, '2026-12-27');
  assert.equal(ops1[0].min, 40);

  const ops2 = parseTranscriptLocal('Last night I read for 30 minutes', USER_AREAS, [], opts);
  assert.equal(ops2.length, 1);
  assert.equal(ops2[0].date, '2026-12-27');
  assert.equal(ops2[0].min, 30);

  const ops3 = parseTranscriptLocal('Yesterday I ran 5 km and today I studied for 1 hour', USER_AREAS, [], opts);
  assert.equal(ops3.length, 2);
  assert.equal(ops3[0].date, '2026-12-27');
  assert.equal(ops3[1].date, '2026-12-28');

  const ruTemp = extractTemporalDate('Вчера занимался фитнесом 1 час', '2026-12-28');
  assert.equal(ruTemp.date, '2026-12-27');
  assert.equal(ruTemp.explicit, true);

  const twoDays = extractTemporalDate('2 days ago I went swimming', '2026-12-28');
  assert.equal(twoDays.date, '2026-12-26');
});

test('quiet energy inference detects low, steady, and high energy and triggers empathetic comfort', () => {
  assert.equal(inferEnergyLevel("I'm exhausted today"), 'low');
  assert.equal(inferEnergyLevel('Feeling energized and strong!'), 'high');
  assert.equal(inferEnergyLevel('Calm steady day'), 'steady');

  const lowWithTask = detectCompanionIntent("I'm exhausted today, only did a 15 minute walk", USER_AREAS, []);
  assert.equal(lowWithTask.energy, 'low');
  assert.equal(lowWithTask.mood, 'comfort');
  assert.equal(lowWithTask.isCompanionOnly, false);

  const taskOnly = extractTaskPortion("I'm exhausted today, only did a 15 minute walk", USER_AREAS, []);
  const ops = parseTranscriptLocal(taskOnly, USER_AREAS, []);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].areaId, 'area_fit');
  assert.equal(ops[0].min, 15);
});

test('cold-start onboarding suggests 2-4 clean Focus Areas tailored to user speech', () => {
  const ops = parseTranscriptLocal('I did 30 minutes of yoga and read 20 pages', [], []);
  const suggested = suggestAreasFromTranscript('I did 30 minutes of yoga and read 20 pages', ops);
  assert.ok(suggested.length >= 2 && suggested.length <= 4);
  const names = suggested.map((s) => s.name);
  assert.ok(names.includes('Movement'));
  assert.ok(names.includes('Reading'));
  const readArea = suggested.find((s) => s.name === 'Reading');
  assert.equal(readArea.metric.enabled, true);
  assert.equal(readArea.metric.unit, 'pages');
});

test('AI client cleanly resolves Trial Proxy, BYOK, and zero-error Local fallback', async () => {
  assert.equal(resolveActiveProvider({ pref: 'auto', geminiKey: '', anthropicKey: '', proxyEndpoint: '', trialRemaining: 15 }), 'local');
  assert.equal(resolveActiveProvider({ pref: 'auto', geminiKey: '', anthropicKey: '', proxyEndpoint: 'https://proxy.example/lumi', trialRemaining: 12 }), 'trial');
  assert.equal(resolveActiveProvider({ pref: 'auto', geminiKey: 'AIza-key', anthropicKey: '', proxyEndpoint: 'https://proxy.example/lumi', trialRemaining: 12 }), 'gemini');
  assert.equal(resolveActiveProvider({ pref: 'auto', geminiKey: '', anthropicKey: '', proxyEndpoint: 'https://proxy.example/lumi', trialRemaining: 0 }), 'local');

  const trialBadge = getProviderDisplayInfo('trial', { trialRemaining: 11 });
  assert.match(trialBadge.badge, /Trial AI/);

  const mockProxyFetch = async (url, init) => {
    assert.equal(url, 'https://proxy.example/lumi');
    const body = JSON.parse(init.body);
    assert.equal(body.mode, 'companion');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        reply: 'Tucked your reading into yesterday — lovely habit!',
        mood: 'happy',
        lang: 'en',
        energy: 'steady',
        operations: [{ action: 'add', targetId: null, areaId: 'area_study', date: '2026-12-27', text: 'Read book', min: 30, metricValue: 20, metricUnit: 'pages', kg: null, note: null }]
      })
    };
  };

  const resp = await askLumiUnified({
    transcript: 'Last night I read 20 pages for 30 minutes',
    areas: USER_AREAS,
    existingEntries: [],
    activeDate: '2026-12-28',
    todayDate: '2026-12-28',
    provider: 'trial',
    proxyEndpoint: 'https://proxy.example/lumi',
    fetchImpl: mockProxyFetch
  });
  assert.equal(resp.energy, 'steady');
  assert.equal(resp.operations.length, 1);
  assert.equal(resp.operations[0].date, '2026-12-27');
  assert.equal(resp.operations[0].metricValue, 20);
  assert.equal(resp.operations[0].metricUnit, 'pages');
});

test('gentle reminder extraction captures Today/Tomorrow reminders without logging them as completed habits', () => {
  const opts = { todayDate: '2026-12-28' };

  const r1 = extractRemindersLocal('Remind me to call Mom', opts);
  assert.equal(r1.reminders.length, 1);
  assert.equal(r1.reminders[0].text, 'Call Mom');
  assert.equal(r1.reminders[0].date, '2026-12-28');
  assert.equal(r1.remainingTranscript, '');
  assert.equal(hasTaskIntent('Remind me to call Mom', USER_AREAS), true);

  const r2 = extractRemindersLocal('Tomorrow I need to pack my gym bag', opts);
  assert.equal(r2.reminders.length, 1);
  assert.equal(r2.reminders[0].text, 'Pack my gym bag');
  assert.equal(r2.reminders[0].date, '2026-12-29');
  assert.equal(r2.remainingTranscript, '');

  const r3 = extractRemindersLocal("Don't forget to water the plants tomorrow", opts);
  assert.equal(r3.reminders.length, 1);
  assert.equal(r3.reminders[0].text, 'Water the plants');
  assert.equal(r3.reminders[0].date, '2026-12-29');

  // Mixed utterance: completed habit + gentle reminder split cleanly
  const r4 = extractRemindersLocal('I did 30 min yoga, and remind me to stretch tomorrow', opts);
  assert.equal(r4.reminders.length, 1);
  assert.equal(r4.reminders[0].text, 'Stretch');
  assert.equal(r4.reminders[0].date, '2026-12-29');
  assert.match(r4.remainingTranscript, /30 min yoga/i);

  // Backfilling "Yesterday I forgot to log my workout" stays a habit, NOT a reminder
  const r5 = extractRemindersLocal('Yesterday I forgot to log my workout', opts);
  assert.equal(r5.reminders.length, 0);
  assert.match(r5.remainingTranscript, /workout/i);

  // AI prompt & response parser support "reminders"
  const prompt = buildCompanionAiPrompt('Remind me to stretch tomorrow', USER_AREAS, [], opts);
  assert.match(prompt, /"reminders"/);
  assert.match(prompt, /2026-12-29/);

  const parsedAi = parseAiCompanionResponse(JSON.stringify({
    reply: 'Saved for tomorrow!',
    mood: 'happy',
    lang: 'en',
    energy: null,
    reminders: [{ text: 'Stretch', date: '2026-12-29' }],
    operations: []
  }), USER_AREAS, [], opts);
  assert.equal(parsedAi.operations.length, 0);
  assert.equal(parsedAi.reminders.length, 1);
  assert.equal(parsedAi.reminders[0].text, 'Stretch');
  assert.equal(parsedAi.reminders[0].date, '2026-12-29');
});

test('reminder trigger phrases, mixed sentences, and multilingual reminders work in Smart Local mode', () => {
  const opts = { todayDate: '2026-12-28', activeDate: '2026-12-28' };

  // 1. Exact prompt example: "Remind me tomorrow to buy groceries"
  const buy = extractRemindersLocal('Remind me tomorrow to buy groceries', opts);
  assert.equal(buy.reminders.length, 1);
  assert.equal(buy.reminders[0].text, 'Buy groceries');
  assert.equal(buy.reminders[0].date, '2026-12-29');
  assert.equal(buy.remainingTranscript, '');

  // 2. Exact prompt example: "Did 30 min Italian study and remind me to call mom"
  const mixed1 = extractRemindersLocal('Did 30 min Italian study and remind me to call mom', opts);
  assert.equal(mixed1.reminders.length, 1);
  assert.equal(mixed1.reminders[0].text, 'Call mom');
  assert.equal(mixed1.reminders[0].date, '2026-12-28');
  const ops1 = parseTranscriptLocal(mixed1.remainingTranscript, USER_AREAS, [], opts);
  assert.equal(ops1.length, 1);
  assert.equal(ops1[0].areaId, 'area_study');
  assert.equal(ops1[0].min, 30);

  // 3. Exact prompt example: "Did 45 minutes at the gym, and remind me tomorrow to buy groceries"
  const mixed2 = extractRemindersLocal('Did 45 minutes at the gym, and remind me tomorrow to buy groceries', opts);
  assert.equal(mixed2.reminders.length, 1);
  assert.equal(mixed2.reminders[0].text, 'Buy groceries');
  assert.equal(mixed2.reminders[0].date, '2026-12-29');
  const ops2 = parseTranscriptLocal(mixed2.remainingTranscript, USER_AREAS, [], opts);
  assert.equal(ops2.length, 1);
  assert.equal(ops2[0].areaId, 'area_fit');
  assert.equal(ops2[0].min, 45);

  // 4. All requested English trigger phrasings
  const cases = [
    ['Reminder: pay electricity bill', 'Pay electricity bill', '2026-12-28'],
    ['Reminder for tomorrow: renew passport', 'Renew passport', '2026-12-29'],
    ['Tomorrow I have to email Sarah', 'Email Sarah', '2026-12-29'],
    ['Tomorrow, I need to buy groceries', 'Buy groceries', '2026-12-29'],
    ["Don't let me forget to take vitamins", 'Take vitamins', '2026-12-28'],
    ['Note for tomorrow: call the dentist', 'Call the dentist', '2026-12-29'],
    ['Can you remind me tomorrow to water plants?', 'Water plants', '2026-12-29'],
    ['Remind me to buy milk and eggs', 'Buy milk and eggs', '2026-12-28']
  ];
  for (const [input, expectedText, expectedDate] of cases) {
    const res = extractRemindersLocal(input, opts);
    assert.equal(res.reminders.length, 1, `Expected 1 reminder for "${input}"`);
    assert.equal(res.reminders[0].text, expectedText, `Text mismatch for "${input}"`);
    assert.equal(res.reminders[0].date, expectedDate, `Date mismatch for "${input}"`);
    assert.equal(res.remainingTranscript, '', `Unexpected remainingTranscript for "${input}": "${res.remainingTranscript}"`);
  }

  // 5. Multilingual reminder triggers (Unicode-safe)
  const ru1 = extractRemindersLocal('Напомни мне завтра купить продукты', opts);
  assert.equal(ru1.reminders.length, 1);
  assert.equal(ru1.reminders[0].text, 'Купить продукты');
  assert.equal(ru1.reminders[0].date, '2026-12-29');

  const ru2 = extractRemindersLocal('Завтра мне нужно позвонить маме', opts);
  assert.equal(ru2.reminders.length, 1);
  assert.equal(ru2.reminders[0].text, 'Позвонить маме');
  assert.equal(ru2.reminders[0].date, '2026-12-29');

  const es = extractRemindersLocal('Recuérdame mañana comprar pan', opts);
  assert.equal(es.reminders.length, 1);
  assert.equal(es.reminders[0].text, 'Comprar pan');
  assert.equal(es.reminders[0].date, '2026-12-29');

  const nl = extractRemindersLocal('Herinner me morgen om boodschappen te doen', opts);
  assert.equal(nl.reminders.length, 1);
  assert.equal(nl.reminders[0].date, '2026-12-29');

  const it = extractRemindersLocal('Ricordami domani di chiamare mamma', opts);
  assert.equal(it.reminders.length, 1);
  assert.equal(it.reminders[0].text, 'Chiamare mamma');
  assert.equal(it.reminders[0].date, '2026-12-29');
});

test('AI mode handles single reminders, mixed habit+reminders, flexible formats, and missed-reminder reconciliation', async () => {
  const opts = { todayDate: '2026-12-28', activeDate: '2026-12-28' };

  // 1. Gemini mode: "Remind me tomorrow to buy groceries"
  const geminiFetch1 = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              reply: 'Got it — I tucked "Buy groceries" into Remind me for tomorrow.',
              mood: 'happy',
              lang: 'en',
              energy: null,
              reminders: [{ text: 'Buy groceries', date: 'tomorrow' }],
              operations: []
            })
          }]
        }
      }]
    })
  });

  const resp1 = await askLumiUnified({
    transcript: 'Remind me tomorrow to buy groceries',
    areas: USER_AREAS,
    existingEntries: [],
    activeDate: '2026-12-28',
    todayDate: '2026-12-28',
    provider: 'gemini',
    geminiKey: 'test-key',
    fetchImpl: geminiFetch1
  });
  assert.equal(resp1.operations.length, 0);
  assert.equal(resp1.reminders.length, 1);
  assert.equal(resp1.reminders[0].text, 'Buy groceries');
  assert.equal(resp1.reminders[0].date, '2026-12-29');

  // 2. Claude mode: "Did 30 min Italian study and remind me to call mom"
  const claudeFetch2 = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      content: [{
        text: JSON.stringify({
          reply: 'Logged 30 min of Italian study and added Call mom to Remind me for today!',
          mood: 'happy',
          lang: 'en',
          energy: null,
          reminders: [{ text: 'Call mom', date: '2026-12-28' }],
          operations: [{
            action: 'add',
            targetId: null,
            areaId: 'area_study',
            date: '2026-12-28',
            text: 'Italian study',
            min: 30,
            metricValue: 30,
            metricUnit: 'min',
            kg: null,
            note: null
          }]
        })
      }]
    })
  });

  const resp2 = await askLumiUnified({
    transcript: 'Did 30 min Italian study and remind me to call mom',
    areas: USER_AREAS,
    existingEntries: [],
    activeDate: '2026-12-28',
    todayDate: '2026-12-28',
    provider: 'anthropic',
    anthropicKey: 'sk-ant-test',
    fetchImpl: claudeFetch2
  });
  assert.equal(resp2.operations.length, 1);
  assert.equal(resp2.operations[0].areaId, 'area_study');
  assert.equal(resp2.operations[0].min, 30);
  assert.equal(resp2.reminders.length, 1);
  assert.equal(resp2.reminders[0].text, 'Call mom');
  assert.equal(resp2.reminders[0].date, '2026-12-28');

  // 3. Safety-net reconciliation: if AI forgets reminders[] and puts reminder into operations[] instead
  const sloppyAiFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              reply: 'Saved your study session!',
              mood: 'happy',
              lang: 'en',
              energy: null,
              reminders: [],
              operations: [
                { action: 'add', targetId: null, areaId: 'area_study', date: '2026-12-28', text: 'Italian study', min: 30, kg: null },
                { action: 'add', targetId: null, areaId: INBOX_ID, date: '2026-12-28', text: 'Call mom', min: null, kg: null }
              ]
            })
          }]
        }
      }]
    })
  });

  const resp3 = await askLumiUnified({
    transcript: 'Did 30 min Italian study and remind me to call mom',
    areas: USER_AREAS,
    existingEntries: [],
    activeDate: '2026-12-28',
    todayDate: '2026-12-28',
    provider: 'gemini',
    geminiKey: 'test-key',
    fetchImpl: sloppyAiFetch
  });
  assert.equal(resp3.operations.length, 1);
  assert.equal(resp3.operations[0].text, 'Italian study');
  assert.equal(resp3.reminders.length, 1);
  assert.equal(resp3.reminders[0].text, 'Call mom');
  assert.equal(resp3.reminders[0].date, '2026-12-28');
  assert.equal(resp3.remindersAugmented, true);

  // 4. Prompt contains explicit trigger phrases and mixed-sentence examples
  const prompt = buildCompanionAiPrompt('Note for tomorrow: buy groceries', USER_AREAS, [], opts);
  assert.match(prompt, /Remind me tomorrow to/i);
  assert.match(prompt, /Note for tomorrow/i);
  assert.match(prompt, /MIXED SENTENCES/i);
});

test('Lazlu branding appears across companion replies and AI prompts while preserving all localStorage keys', () => {
  const call = detectCompanionIntent('Lazlu Lazlu!', USER_AREAS, []);
  assert.equal(call.mood, 'blush');
  assert.equal(call.isCompanionOnly, true);
  assert.match(call.reply, /Lazlu/);
  assert.doesNotMatch(call.reply, /Lumi/i);

  const who = detectCompanionIntent('Who are you?', USER_AREAS, []);
  assert.match(who.reply, /Lazlu/);
  assert.doesNotMatch(who.reply, /Lumi/i);

  const ruWho = detectCompanionIntent('Кто ты?', USER_AREAS, []);
  assert.match(ruWho.reply, /Лазлу/);
  assert.doesNotMatch(ruWho.reply, /Луми/i);

  const rem = extractRemindersLocal('Hey Lazlu, remind me tomorrow to buy groceries', { todayDate: '2026-12-28' });
  assert.equal(rem.reminders.length, 1);
  assert.equal(rem.reminders[0].text, 'Buy groceries');
  assert.equal(rem.reminders[0].date, '2026-12-29');

  const prompt = buildCompanionAiPrompt('Hello Lazlu', USER_AREAS, [], { todayDate: '2026-12-28' });
  assert.match(prompt, /You are Lazlu/);
  assert.doesNotMatch(prompt, /Lumi/);

  // Existing localStorage keys remain 100% untouched for zero data loss
  assert.equal(STORAGE_KEY, 'daily-tracker-v3');
  assert.equal(AI_STORAGE_KEYS.geminiKey, 'lumi-gemini-key');
  assert.equal(AI_STORAGE_KEYS.anthropicKey, 'tracker-key');
  assert.equal(AI_STORAGE_KEYS.provider, 'lumi-ai-provider');
  assert.equal(AI_STORAGE_KEYS.proxyEndpoint, 'lumi-proxy-endpoint');
  assert.equal(AI_STORAGE_KEYS.trialUsed, 'lumi-trial-used');
});







